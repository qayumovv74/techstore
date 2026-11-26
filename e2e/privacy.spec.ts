import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { CONSENT_VERSION } from "../src/content/legal";
import { unsubscribeUrl } from "../src/lib/unsubscribe";
import { confirmEmail, fillSignup, sessionSecret, sql } from "./helpers";

const PASSWORD = "secret123";

/** Путь из ссылки «Отписаться», какой она будет в письме */
function unsubscribePath(userId: string) {
  const url = new URL(unsubscribeUrl("http://localhost", userId, sessionSecret()));
  return url.pathname + url.search;
}

async function signUp(page: Page, opts: { age?: string; marketing?: boolean } = {}) {
  const email = `privacy-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@test.ru`;
  await page.goto("/register");
  await page.waitForLoadState("networkidle");
  await fillSignup(page, { name: "Приватный Покупатель", email, password: PASSWORD, ...opts });
  if (opts.age === "14–17 лет") await page.getByRole("checkbox", { name: /родитель или другой законный представитель знает/i }).check();
  await page.getByRole("button", { name: "Создать аккаунт" }).filter({ visible: true }).click();
  await page.waitForURL("**/account");
  const [user] = await sql<{ id: string }>("select id from users where email = $1", [email]);
  return { email, id: user.id };
}

test.describe("данные покупателя", () => {
  test.skip(({ isMobile }) => isMobile, "проверяем на десктопе");

  test("«Скачать мои данные» отдаёт JSON без пароля", async ({ page }) => {
    const { email } = await signUp(page);
    await page.goto("/account/profile");
    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: "Скачать мои данные" }).click();
    const file = await (await download).path();
    const text = readFileSync(file, "utf8");
    const data = JSON.parse(text);
    expect(data.profile.email).toBe(email);
    expect(data.consents[0]).toMatchObject({ kind: "PERSONAL_DATA", granted: true, version: CONSENT_VERSION, source: "register" });
    expect(data.logins.length).toBeGreaterThan(0);
    expect(text).not.toMatch(/password|argon2|session_?version/i);
  });

  test("рассылка: только по своей галочке, отписка из письма в один клик", async ({ page }) => {
    const { id } = await signUp(page, { marketing: true });
    const opted = async () => (await sql<{ m: boolean }>("select marketing_opt_in as m from users where id = $1", [id]))[0].m;
    expect(await opted()).toBe(true);

    // подделанная ссылка ничего не меняет
    await page.goto(`/api/unsubscribe?u=${id}&t=forged`);
    await expect(page.getByRole("heading", { name: "Ссылка не сработала" })).toBeVisible();
    expect(await opted()).toBe(true);

    // настоящая ссылка из письма — без входа в аккаунт
    await page.context().clearCookies();
    await page.goto(unsubscribePath(id));
    await expect(page.getByRole("heading", { name: "Вы отписались" })).toBeVisible();
    expect(await opted()).toBe(false);

    // кнопка «Отписаться» почтовой программы (RFC 8058) — POST на ту же ссылку
    const post = await page.request.post(unsubscribePath(id), { form: { "List-Unsubscribe": "One-Click" } });
    expect(post.status()).toBe(200);

    const log = await sql<{ granted: boolean; source: string }>(
      "select granted, source from consents where user_id = $1 and kind = 'MARKETING' order by created_at",
      [id],
    );
    expect(log).toEqual([
      { granted: true, source: "register" },
      { granted: false, source: "unsubscribe" },
    ]);
  });

  test("переключатель рассылки в профиле пишет согласие в журнал", async ({ page }) => {
    const { id } = await signUp(page);
    await page.goto("/account/profile");
    await page.waitForLoadState("networkidle");
    const box = page.getByRole("checkbox", { name: /Новости и скидки на почту/ });
    await expect(box).not.toBeChecked();
    await box.check();
    await page.getByRole("button", { name: "Применить" }).click();
    await expect(page.getByText("Подписка включена")).toBeVisible();
    const log = await sql("select kind, granted, source from consents where user_id = $1 and kind = 'MARKETING'", [id]);
    expect(log).toEqual([{ kind: "MARKETING", granted: true, source: "profile" }]);
  });

  test("удаление аккаунта стирает личные данные и закрывает сессии", async ({ page }) => {
    const { email, id } = await signUp(page);
    await page.goto("/account/addresses");
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Улица и дом").filter({ visible: true }).fill("ул. Тверская, д. 7");
    await page.getByRole("button", { name: "Добавить адрес" }).filter({ visible: true }).click();
    await expect(page.locator("li", { hasText: "ул. Тверская, д. 7" })).toBeVisible({ timeout: 15_000 });

    await page.goto("/account/profile");
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Удалить аккаунт" }).click();
    const confirm = page.getByRole("region", { name: "Подтверждение удаления аккаунта" });
    await expect(confirm).toContainText("Восстановить аккаунт будет нельзя");
    await confirm.getByRole("button", { name: "Да, удалить аккаунт" }).click();
    await page.waitForURL("**/account-deleted");

    const [user] = await sql<{ email: string; name: string; phone: string | null; deleted: boolean }>(
      "select email, name, phone, deleted_at is not null as deleted from users where id = $1",
      [id],
    );
    expect(user).toEqual({ email: `deleted-${id}@deleted.invalid`, name: "Покупатель", phone: null, deleted: true });
    expect(await sql("select 1 from addresses where user_id = $1", [id])).toHaveLength(0);
    expect(await sql("select 1 from auth_events where email = $1", [email])).toHaveLength(0);
    const [withdrawn] = await sql("select granted, source from consents where user_id = $1 and kind = 'PERSONAL_DATA' order by created_at desc limit 1", [id]);
    expect(withdrawn).toEqual({ granted: false, source: "account_deleted" });

    // сессии больше нет, старый пароль не подходит
    await page.goto("/account");
    await expect(page).toHaveURL(/\/login/);
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Email").filter({ visible: true }).fill(email);
    await page.getByLabel("Пароль").filter({ visible: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Войти" }).filter({ visible: true }).last().click();
    await expect(page.locator("p[role=alert]")).toHaveText("Неверный email или пароль");
  });

  test("старый аккаунт без согласия и подросток: галочки при оформлении заказа", async ({ page }) => {
    const { id } = await signUp(page, { age: "14–17 лет" });
    await confirmEmail(page);
    // как будто аккаунт создан до галочек
    await sql("update users set consent_version = null where id = $1", [id]);

    await page.goto("/product/jbl-flip-7");
    await page.waitForLoadState("networkidle");
    await page.locator("main").last().getByRole("button", { name: "Купить" }).first().click();
    await expect(page.locator("main").last().getByRole("link", { name: /В корзине/ }).first()).toBeVisible();

    await page.goto("/checkout");
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Телефон").filter({ visible: true }).fill("89001234567");
    await page.getByLabel(/Улица и дом/).filter({ visible: true }).fill("ул. Тверская, д. 7");
    const consent = page.getByRole("checkbox", { name: /согласие на обработку персональных данных/ });
    const parental = page.getByRole("checkbox", { name: /Родитель или другой законный представитель согласен на эту покупку/ });
    await expect(consent).not.toBeChecked();
    await expect(parental).not.toBeChecked();
    await page.getByRole("button", { name: "Перейти к оплате" }).click();
    await expect(page.getByText("Без согласия на обработку данных мы не сможем доставить заказ")).toBeVisible();
    await expect(page.getByText("Покупку нужно согласовать с родителем или законным представителем")).toBeVisible();

    await consent.check();
    await parental.check();
    await page.getByRole("button", { name: "Перейти к оплате" }).click();
    await page.waitForURL(/\/mock-pay\//);

    const rows = await sql<{ kind: string; has_order: boolean }>(
      "select kind, order_id is not null as has_order from consents where user_id = $1 and source = 'checkout' order by kind::text",
      [id],
    );
    expect(rows).toEqual([
      { kind: "PARENTAL", has_order: true },
      { kind: "PERSONAL_DATA", has_order: true },
    ]);
    const [user] = await sql<{ consent_version: string }>("select consent_version from users where id = $1", [id]);
    expect(user.consent_version).toBe(CONSENT_VERSION);
  });
});

test.describe("отзывы", () => {
  test.skip(({ isMobile }) => isMobile, "проверяем на десктопе");

  test("на главной видны и низкие оценки, сотрудник отзыв не оставит", async ({ page }) => {
    // отзыв с оценкой 2 от демо-покупателя (как будто он купил товар)
    const text = `Батарея садится за полдня, ${Date.now()}`;
    await sql(
      `insert into reviews (product_id, user_id, rating, text)
       select p.id, u.id, 2, $1 from products p, users u
       where p.slug = 'anker-powercore-10000' and u.email = 'user@techstore.ru'
       on conflict (user_id, product_id) do update set rating = 2, text = $1, hidden = false, created_at = now()`,
      [text],
    );
    await page.goto("/");
    // карусель держит копию слайда для анимации — берём первый
    await expect(page.getByText(text).first()).toBeVisible();

    await page.goto("/login");
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Email").filter({ visible: true }).fill("manager@techstore.ru");
    await page.getByLabel("Пароль").filter({ visible: true }).fill("demo12345");
    await page.getByRole("button", { name: "Войти" }).filter({ visible: true }).last().click();
    await page.waitForURL("**/admin");
    await page.goto("/product/anker-powercore-10000");
    await expect(page.getByText("Сотрудники магазина не оставляют отзывы.")).toBeVisible();
    // скрыть можно только с причиной
    await expect(page.getByRole("combobox", { name: /Причина скрытия отзыва/ }).first()).toBeVisible();
  });
});
