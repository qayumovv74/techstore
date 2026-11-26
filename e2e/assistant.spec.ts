import { expect, test, type Page } from "@playwright/test";
import { sql } from "./helpers";

async function openChat(page: Page) {
  await page.goto("/");
  await page.waitForLoadState("load");
  await page.getByRole("button", { name: "Открыть помощника" }).click();
  const chat = page.getByRole("dialog", { name: "Помощник TechStore" });
  await expect(chat).toBeVisible();
  return chat;
}

async function ask(chat: ReturnType<Page["getByRole"]>, text: string) {
  const replies = chat.getByRole("group", { name: "Оценить ответ" });
  const before = await replies.count();
  await chat.getByLabel("Сообщение помощнику").fill(text);
  await chat.getByRole("button", { name: "Отправить" }).click();
  await expect(replies).toHaveCount(before + 1, { timeout: 20_000 });
}

test.describe("помощник", () => {
  test.skip(({ isMobile }) => isMobile, "проверяем на десктопе");

  test("помнит, о чём говорили, и сравнивает модели", async ({ page }) => {
    const chat = await openChat(page);
    await ask(chat, "смартфон до 60 000");
    await expect(chat.getByText(/Нашёл \d+ смартфон/).last()).toBeVisible();
    // уточнение без слова «смартфон» — помощник помнит категорию и бюджет
    await ask(chat, "а samsung?");
    await expect(chat.getByText(/смартфон\S* Samsung до 60\s000/).last()).toBeVisible();

    await ask(chat, "сравни airpods 4 и airpods pro 3");
    const table = chat.getByRole("table", { name: /AirPods 4 и Apple AirPods Pro 3/ });
    await expect(table).toBeVisible();
    await expect(table.getByRole("row", { name: /Шумоподавление/ })).toContainText("Да");
    await expect(chat.getByText("Шумоподавление есть только у Apple AirPods Pro 3.")).toBeVisible();
  });

  test("опечатки и английская раскладка", async ({ page }) => {
    const chat = await openChat(page);
    await ask(chat, "yfeiybrb c ievjgjlfdktybtv"); // «наушники с шумоподавлением» в английской раскладке
    await expect(chat.getByText(/наушников с шумоподавлением/).last()).toBeVisible();
    await ask(chat, "самсунк галакси с25");
    await expect(chat.getByText(/Samsung Galaxy S25 256GB — /).last()).toBeVisible();
  });

  test("«Полезно», «Не то» и «Назад»", async ({ page }) => {
    const chat = await openChat(page);
    // уникальный хвост из букв: длинные числа в сохранённых вопросах заменяются звёздочками
    const question = `ноутбук для учёбы ${Math.random().toString(36).replace(/[^a-z]/g, "").slice(0, 6)}`;
    await ask(chat, question);
    const group = chat.getByRole("group", { name: "Оценить ответ" }).last();

    // «Не то» — оценка уходит в админку, а помощник сразу предлагает, как уточнить
    await group.getByRole("button", { name: "Не то" }).click();
    await expect(group.getByRole("button", { name: "Не то" })).toHaveAttribute("aria-pressed", "true");
    await expect(chat.getByText("Понял, это не то.")).toBeVisible();
    await expect(chat.getByRole("button", { name: "Подешевле" }).last()).toBeVisible();
    await expect
      .poll(async () => (await sql<{ kind: string; intent: string }>("select kind, intent from assistant_feedback where question = $1", [question]))[0])
      .toEqual({ kind: "DOWN", intent: "search:laptops" });

    // уточнение работает в контексте прошлого ответа
    await chat.getByRole("button", { name: "Подешевле" }).last().click();
    await expect(chat.getByText(/оутбук\S* дешевле/i).last()).toBeVisible({ timeout: 20_000 });
    await chat.getByRole("group", { name: "Оценить ответ" }).last().getByRole("button", { name: "Полезно" }).click();
    await expect(chat.getByText("Спасибо!")).toBeVisible();
    await expect.poll(async () => (await sql("select 1 from assistant_feedback where question = 'Подешевле' and kind = 'UP'")).length).toBeGreaterThan(0);

    // «Назад» убирает последний вопрос с ответом и возвращает вопрос в поле — можно спросить иначе
    await chat.getByRole("button", { name: "Назад" }).last().click();
    await expect(chat.getByLabel("Сообщение помощнику")).toHaveValue("Подешевле");
    await expect(chat.getByText(/оутбук\S* дешевле/i)).toHaveCount(0);
    await expect(chat.getByText(/Нашёл \d+ ноутбук/).last()).toBeVisible();
  });

  test("вопрос без ответа: попадает в админку без личных данных, сотрудник учит помощника", async ({ page, browser }) => {
    // только буквы: длинные числа в вопросах заменяются звёздочками
    const topic = `марсоход-${Math.random().toString(36).replace(/[^a-z]/g, "").slice(0, 6)}`;
    const chat = await openChat(page);
    await ask(chat, `можно ли купить ${topic}? мой номер +7 900 123-45-67`);
    await expect(chat.getByText(/записал его, чтобы научиться/).last()).toBeVisible();

    const [row] = await sql<{ question: string; kind: string }>("select question, kind from assistant_feedback where question like $1", [`%${topic}%`]);
    expect(row.kind).toBe("UNANSWERED");
    expect(row.question).toBe(`можно ли купить ${topic}? мой номер ***`);

    // менеджер видит вопрос и учит помощника
    const staff = await browser.newPage();
    await staff.goto("/login");
    await staff.waitForLoadState("networkidle");
    await staff.getByLabel("Email").filter({ visible: true }).fill("manager@techstore.ru");
    await staff.getByLabel("Пароль").filter({ visible: true }).fill("demo12345");
    await staff.getByRole("button", { name: "Войти" }).filter({ visible: true }).last().click();
    await staff.waitForURL("**/admin");
    await staff.goto("/admin/assistant");
    const item = staff.getByRole("listitem").filter({ hasText: topic });
    await expect(item).toContainText("Без ответа");
    await item.getByRole("link", { name: "Научить" }).click();
    await staff.waitForURL(/teach=/);
    const form = staff.locator("#new");
    await expect(form.getByLabel(/Как спрашивают/)).toHaveValue(row.question);
    await form.getByLabel(/Как спрашивают/).fill(`можно ли купить ${topic}\nгде взять ${topic}`);
    await form.getByLabel("Ответ помощника").fill(`${topic} мы не продаём — только технику для дома и работы.`);
    await form.getByLabel(/Ссылка на страницу магазина/).fill("https://example.com");
    await form.getByRole("button", { name: "Научить помощника" }).click();
    await expect(form.getByText("Ссылка должна начинаться с /")).toBeVisible();
    await form.getByLabel(/Ссылка на страницу магазина/).fill("/catalog");
    await form.getByLabel("Подпись ссылки").fill("Каталог");
    await form.getByRole("button", { name: "Научить помощника" }).click();
    await expect(form.getByText("Помощник выучил новый ответ")).toBeVisible();
    expect(await sql("select 1 from assistant_feedback where question = $1 and resolved_at is null", [row.question])).toHaveLength(0);

    // проверка в админке и в чате: похожая формулировка с опечаткой
    await staff.getByLabel("Вопрос помощнику").fill(`где взять ${topic}`);
    await staff.getByRole("button", { name: "Спросить" }).click();
    await expect(staff.getByTestId("try-answer")).toContainText("мы не продаём");
    await staff.close();

    await ask(chat, `где можно взять ${topic}`);
    await expect(chat.getByText(`${topic} мы не продаём — только технику для дома и работы.`)).toBeVisible();
    await expect(chat.getByRole("link", { name: "Каталог →" }).last()).toHaveAttribute("href", "/catalog");
  });
});
