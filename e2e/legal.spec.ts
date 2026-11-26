import { expect, test } from "@playwright/test";
import { COOKIES, CONSENT_VERSION, LEGAL_LINKS } from "../src/content/legal";
import { signPendingSignup } from "../src/lib/signup-token";
import { envFileValue, fillSignup, finishSignup, sessionSecret, sql } from "./helpers";

const uniqueEmail = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@test.ru`;

test.describe("документы", () => {
  test("все документы открываются, ссылки на них — в футере", async ({ page }) => {
    for (const { href, label } of LEGAL_LINKS) {
      const res = await page.goto(href);
      expect(res?.status(), href).toBe(200);
      await expect(page.getByRole("heading", { level: 1 }), href).toBeVisible();
      await expect(page.locator("footer").getByRole("link", { name: label }).first(), href).toBeAttached();
    }
    await expect(page.locator("footer").getByRole("link", { name: "Настройки cookie" })).toHaveAttribute("href", "/legal/cookies#settings");
  });

  test("в документах и реквизитах нет внутреннего ящика поддержки", async ({ page }) => {
    const inbox = process.env.SUPPORT_INBOX ?? envFileValue("SUPPORT_INBOX");
    test.skip(!inbox, "SUPPORT_INBOX не задан");
    for (const url of ["/requisites", "/contacts", "/support", "/legal/privacy", "/legal/terms", "/legal/returns"]) {
      await page.goto(url);
      expect(await page.content(), url).not.toContain(inbox!);
    }
  });

  test("нет рассрочки, «успейте» и выдуманных обещаний", async ({ page, request }) => {
    for (const url of ["/", "/product/apple-airpods-4", "/support"]) {
      await page.goto(url);
      await expect(page.locator("main").last()).toBeVisible();
      const text = await page.locator("body").innerText();
      expect(text, url).not.toMatch(/рассрочк|0-0-12|успейте/i);
    }
    expect((await request.get("/installment")).status()).toBe(404);
  });

  test("у всех картинок есть alt", async ({ page }) => {
    for (const url of ["/", "/product/apple-iphone-17-pro-256gb", "/catalog"]) {
      await page.goto(url);
      await page.waitForLoadState("load");
      expect(await page.locator("img:not([alt])").count(), url).toBe(0);
    }
  });
});

test.describe("cookie", () => {
  test("баннер: виден, работает с клавиатуры и после «Понятно» не возвращается", async ({ page, context }) => {
    await page.goto("/");
    const banner = page.getByRole("region", { name: "Уведомление о cookie" });
    await expect(banner).toBeVisible();
    await expect(banner.getByRole("link", { name: "Подробнее о cookie" })).toHaveAttribute("href", "/legal/cookies");

    // Tab: сначала «Перейти к содержимому», дальше — ссылка и кнопка баннера
    const accept = banner.getByRole("button", { name: "Понятно" });
    for (let i = 0; i < 8 && !(await accept.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(accept).toBeFocused();
    await page.keyboard.press("Enter");
    // ответ сервера и перерисовка страницы — под нагрузкой dev-сервера это может занять несколько секунд
    await expect(banner).toHaveCount(0, { timeout: 15_000 });

    await page.reload();
    await expect(page.getByRole("region", { name: "Уведомление о cookie" })).toHaveCount(0);
    const consent = (await context.cookies()).find((c) => c.name === "ts_consent");
    expect(consent?.value).toBe("necessary");
    // 12 месяцев, как в политике
    expect(consent!.expires * 1000 - Date.now()).toBeGreaterThan(360 * 24 * 3600 * 1000);

    // в настройках выбор можно сбросить — баннер вернётся
    await page.goto("/legal/cookies#settings");
    await page.locator("#settings").getByRole("button", { name: "Сбросить выбор" }).click();
    await expect(page.getByRole("region", { name: "Уведомление о cookie" })).toBeVisible({ timeout: 15_000 });
  });

  test("сайт ставит только cookie из списка в политике", async ({ page, context, isMobile }) => {
    test.skip(isMobile, "проверяем на десктопе");
    await page.goto("/delivery");
    await page.getByRole("region", { name: "Уведомление о cookie" }).getByRole("button", { name: "Понятно" }).click();

    // город доставки
    const header = page.locator("header");
    await header.getByRole("button", { name: /Москва/ }).first().click();
    const input = page.getByRole("combobox", { name: "Название города" });
    await input.fill("Каз");
    await input.press("Enter");
    await expect(header.getByRole("button", { name: /Казань/ }).first()).toBeVisible();

    // корзина без входа
    await page.goto("/product/apple-airpods-4");
    await page.waitForLoadState("networkidle");
    await page.locator("main").last().getByRole("button", { name: "Купить" }).first().click();
    await expect(page.locator("main").last().getByRole("link", { name: /В корзине/ }).first()).toBeVisible();
    expect((await context.cookies()).map((c) => c.name)).toContain("ts_cart");

    // вход через Яндекс ID (до самого Яндекса не идём — только первый шаг)
    const yandex = await page.request.get("/api/auth/yandex", { maxRedirects: 0 });
    expect(yandex.status()).toBeGreaterThanOrEqual(300);

    // регистрация — cookie сессии
    await page.goto("/register");
    await page.waitForLoadState("networkidle");
    await fillSignup(page, { name: "Куки Тест", email: uniqueEmail("cookies"), password: "secret123" });
    await finishSignup(page);

    // в разработке cookie сессии без префикса __Host- (он работает только по https)
    const allowed = COOKIES.map((c) => c.name.replace(/^__Host-/, ""));
    const set = [...new Set((await context.cookies()).map((c) => c.name))];
    for (const name of set) expect(allowed, `cookie ${name} нет в политике`).toContain(name);
    for (const name of ["ts_consent", "ts_city", "ts_session", "ts_yandex_oauth"]) expect(set).toContain(name);
  });
});

test.describe("вход через Яндекс ID", () => {
  test("на входе нет Google, кнопка ведёт на Яндекс с PKCE S256", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("link", { name: "Войти с Яндекс ID" })).toBeVisible();
    expect(await page.locator("main").last().innerText()).not.toMatch(/google/i);

    const res = await page.request.get("/api/auth/yandex?next=/checkout", { maxRedirects: 0 });
    const location = new URL(res.headers()["location"]);
    expect(location.origin + location.pathname).toBe("https://oauth.yandex.com/authorize");
    const q = location.searchParams;
    expect(q.get("response_type")).toBe("code");
    expect(q.get("client_id")).toBe("e2e-yandex-client");
    expect(q.get("scope")).toBe("login:email login:info");
    expect(q.get("code_challenge_method")).toBe("S256");
    expect(q.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(q.get("redirect_uri")).toMatch(/\/api\/auth\/yandex\/callback$/);
    expect(q.get("state")).toBeTruthy();
  });

  test("скрипты Яндекса разрешены только на страницах входа и регистрации", async ({ request }) => {
    for (const path of ["/login", "/register"]) {
      const res = await request.get(path);
      const csp = res.headers()["content-security-policy"];
      expect(csp).toContain("script-src 'self' 'unsafe-inline'");
      expect(csp).toContain("https://yastatic.net");
      expect(csp).toContain("frame-src https://autofill.yandex.ru");
      // окно входа Яндекса должно вернуть ответ странице с кнопкой
      expect(res.headers()["cross-origin-opener-policy"]).toBe("same-origin-allow-popups");
    }
    for (const path of ["/", "/catalog", "/checkout", "/register/confirm"]) {
      const res = await request.get(path, { maxRedirects: 0 });
      expect(res.headers()["content-security-policy"]).not.toContain("yandex");
      expect(res.headers()["cross-origin-opener-policy"]).toBe("same-origin");
    }
    // в тестах официальная кнопка выключена (YANDEX_BUTTON=0) — страницы приёма токена нет
    expect((await request.get("/auth/yandex/token")).status()).toBe(404);
  });

  test("чужой state при возврате не пускает", async ({ page }) => {
    await page.goto("/api/auth/yandex/callback?code=fake&state=forged");
    await expect(page).toHaveURL(/\/login\?oauth=state/);
    await expect(page.getByRole("alert").first()).toContainText("устарела");
  });

  test("первый вход: аккаунт появляется только после возраста и согласия", async ({ page, context, baseURL }) => {
    const email = uniqueEmail("yandex");
    const yandexId = `e2e-${Date.now()}-${Math.round(Math.random() * 1e6)}`;
    // так выглядит cookie после возврата от Яндекса: имя и почта есть, аккаунта ещё нет
    const token = await signPendingSignup({ yandexId, email, name: "Яндекс Тестов", next: "" }, sessionSecret());
    // как ставит сайт: только для /register, чтобы cookie не уходила с другими запросами
    await context.addCookies([{ name: "ts_signup", value: token, domain: new URL(baseURL!).hostname, path: "/register", httpOnly: true }]);

    await page.goto("/register/yandex");
    await page.waitForLoadState("networkidle");
    await expect(page.getByText(email)).toBeVisible();
    expect(await sql("select 1 from users where email = $1", [email])).toHaveLength(0);

    await page.getByRole("button", { name: "Создать аккаунт" }).click();
    await expect(page.getByText("Выберите возраст")).toBeVisible();
    await expect(page.getByText(/Без согласия на обработку персональных данных/)).toBeVisible();
    expect(await sql("select 1 from users where email = $1", [email])).toHaveLength(0);

    await page.getByLabel("18 лет и старше").check();
    await page.getByRole("checkbox", { name: /согласие на обработку персональных данных/ }).check();
    await page.getByRole("button", { name: "Создать аккаунт" }).click();
    await page.waitForURL("**/account");

    const [user] = await sql<{ id: string; yandex_id: string; verified: boolean; age_group: string; marketing_opt_in: boolean }>(
      "select id, yandex_id, email_verified_at is not null as verified, age_group, marketing_opt_in from users where email = $1",
      [email],
    );
    expect(user).toMatchObject({ yandex_id: yandexId, verified: true, age_group: "ADULT", marketing_opt_in: false });
    const consents = await sql("select kind, granted, version, source from consents where user_id = $1", [user.id]);
    expect(consents).toEqual([{ kind: "PERSONAL_DATA", granted: true, version: CONSENT_VERSION, source: "yandex" }]);
    expect((await context.cookies()).map((c) => c.name)).not.toContain("ts_signup");
  });
});

test.describe("регистрация: возраст и согласия", () => {
  test.skip(({ isMobile }) => isMobile, "проверяем на десктопе");

  test("галочки пустые, младше 14 — нельзя, 14–17 — только с согласием родителя", async ({ page }) => {
    await page.goto("/register");
    await page.waitForLoadState("networkidle");
    const consent = page.getByRole("checkbox", { name: /согласие на обработку персональных данных/ });
    const marketing = page.getByRole("checkbox", { name: /новости и скидки/i });
    await expect(consent).not.toBeChecked();
    await expect(marketing).not.toBeChecked();

    const email = uniqueEmail("teen");
    await page.getByLabel("Имя").filter({ visible: true }).fill("Подросток");
    await page.getByLabel("Email").filter({ visible: true }).fill(email);
    await page.getByLabel("Пароль").filter({ visible: true }).fill("secret123");
    await page.getByRole("button", { name: "Получить код" }).click();
    await expect(page.getByText("Выберите возраст")).toBeVisible();
    await expect(page.getByText(/Без согласия на обработку персональных данных/)).toBeVisible();

    await page.getByLabel("Младше 14 лет").check();
    await expect(page.getByRole("alert").filter({ hasText: "Зарегистрироваться можно с 14 лет" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Получить код" })).toBeDisabled();

    // после ошибки пароль не возвращается в форму (так безопаснее) — вводим заново
    await page.getByLabel("14–17 лет").check();
    await page.getByRole("checkbox", { name: /согласие на обработку персональных данных/ }).check();
    await page.getByLabel("Пароль").filter({ visible: true }).fill("secret123");
    await page.getByRole("button", { name: "Получить код" }).click();
    await expect(page.getByText("Нужно подтвердить, что родитель или законный представитель согласен")).toBeVisible();
    expect(await sql("select 1 from users where email = $1", [email])).toHaveLength(0);

    await page.getByRole("checkbox", { name: /родитель или другой законный представитель знает/i }).check();
    await page.getByLabel("Пароль").filter({ visible: true }).fill("secret123");
    await finishSignup(page);

    const [user] = await sql<{ id: string; age_group: string; consent_version: string }>(
      "select id, age_group, consent_version from users where email = $1",
      [email],
    );
    expect(user.age_group).toBe("TEEN");
    expect(user.consent_version).toBe(CONSENT_VERSION);
    const kinds = (await sql<{ kind: string }>("select kind from consents where user_id = $1 and granted order by kind::text", [user.id])).map(
      (r) => r.kind,
    );
    expect(kinds).toEqual(["PARENTAL", "PERSONAL_DATA"]);
  });
});
