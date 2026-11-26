import { expect, test } from "@playwright/test";
import { CONSENT_VERSION } from "../src/content/legal";
import { fillSignup, sql } from "./helpers";

const uniqueEmail = (p: string) => `${p}-${Date.now()}-${Math.round(Math.random() * 1e5)}@test.ru`;

test.describe("регистрация по коду из письма", () => {
  test.skip(({ isMobile }) => isMobile, "проверяем на десктопе");

  test("аккаунт появляется только после верного кода", async ({ page, context }) => {
    const email = uniqueEmail("code");
    await page.goto("/register?next=/cart");
    await page.waitForLoadState("networkidle");
    await fillSignup(page, { name: "Код Тестов", email, password: "secret123", marketing: true });
    await page.getByRole("button", { name: "Получить код" }).click();
    await page.waitForURL("**/register/confirm");
    await expect(page.getByText(email)).toBeVisible();

    // до кода аккаунта нет, в заявке только хеш кода
    expect(await sql("select 1 from users where email = $1", [email])).toHaveLength(0);
    const [pending] = await sql<{ code_hash: string; attempts: number }>("select code_hash, attempts from pending_signups where email = $1", [email]);
    const code = (await page.getByTestId("dev-code").textContent())!.trim();
    expect(code).toMatch(/^\d{6}$/);
    expect(pending.code_hash).not.toContain(code);
    expect(pending.code_hash).toMatch(/^[0-9a-f]{64}$/);

    // неверный код тратит попытку
    const wrong = code === "000000" ? "111111" : "000000";
    await page.getByLabel("Код из письма").fill(wrong);
    await page.getByRole("button", { name: "Подтвердить и создать аккаунт" }).click();
    await expect(page.getByText("Неверный код. Осталось попыток: 4.")).toBeVisible();
    expect(await sql("select 1 from users where email = $1", [email])).toHaveLength(0);

    // повторно отправить можно только через минуту
    await expect(page.getByRole("button", { name: /Отправить код ещё раз через \d+ с/ })).toBeDisabled();

    await page.getByLabel("Код из письма").fill(code);
    await page.getByRole("button", { name: "Подтвердить и создать аккаунт" }).click();
    await page.waitForURL("**/cart");

    const [user] = await sql<{ id: string; verified: boolean; marketing_opt_in: boolean; consent_version: string }>(
      "select id, email_verified_at is not null as verified, marketing_opt_in, consent_version from users where email = $1",
      [email],
    );
    expect(user).toMatchObject({ verified: true, marketing_opt_in: true, consent_version: CONSENT_VERSION });
    const consents = await sql("select kind, source from consents where user_id = $1 order by kind::text", [user.id]);
    expect(consents).toEqual([
      { kind: "MARKETING", source: "register" },
      { kind: "PERSONAL_DATA", source: "register" },
    ]);
    expect(await sql("select 1 from pending_signups where email = $1", [email])).toHaveLength(0);
    expect((await context.cookies()).map((c) => c.name)).not.toContain("ts_pending");
  });

  test("после 5 неверных кодов нужен новый код, а новый код работает", async ({ page }) => {
    const email = uniqueEmail("attempts");
    await page.goto("/register");
    await page.waitForLoadState("networkidle");
    await fillSignup(page, { name: "Попытки Тестов", email, password: "secret123" });
    await page.getByRole("button", { name: "Получить код" }).click();
    await page.waitForURL("**/register/confirm");
    const code = (await page.getByTestId("dev-code").textContent())!.trim();
    const wrong = code === "000000" ? "111111" : "000000";

    for (let left = 4; left >= 0; left--) {
      await page.getByLabel("Код из письма").fill(wrong);
      await page.getByRole("button", { name: "Подтвердить и создать аккаунт" }).click();
      await expect(page.getByText(left > 0 ? `Осталось попыток: ${left}.` : "попытки закончились")).toBeVisible();
    }
    // даже верный код больше не принимается
    await page.getByLabel("Код из письма").fill(code);
    await page.getByRole("button", { name: "Подтвердить и создать аккаунт" }).click();
    await expect(page.getByText("Попытки закончились. Отправьте новый код")).toBeVisible();
    expect(await sql("select 1 from users where email = $1", [email])).toHaveLength(0);

    // как будто минута прошла
    await sql("update pending_signups set last_sent_at = now() - interval '2 minutes' where email = $1", [email]);
    await page.reload();
    await page.getByRole("button", { name: "Отправить код ещё раз" }).click();
    await expect(page.getByText("Отправили новый код")).toBeVisible();
    const fresh = (await page.getByTestId("dev-code").textContent())!.trim();
    await page.getByLabel("Код из письма").fill(fresh);
    await page.getByRole("button", { name: "Подтвердить и создать аккаунт" }).click();
    await page.waitForURL("**/account");
    expect(await sql("select 1 from users where email = $1", [email])).toHaveLength(1);
  });

  test("истёкший код не подходит, на занятую почту код не шлём", async ({ page }) => {
    const email = uniqueEmail("expired");
    await page.goto("/register");
    await page.waitForLoadState("networkidle");
    await fillSignup(page, { name: "Срок Тестов", email, password: "secret123" });
    await page.getByRole("button", { name: "Получить код" }).click();
    await page.waitForURL("**/register/confirm");
    const code = (await page.getByTestId("dev-code").textContent())!.trim();
    await sql("update pending_signups set expires_at = now() - interval '1 minute' where email = $1", [email]);
    await page.getByLabel("Код из письма").fill(code);
    await page.getByRole("button", { name: "Подтвердить и создать аккаунт" }).click();
    await expect(page.getByText("Код истёк")).toBeVisible();
    expect(await sql("select 1 from users where email = $1", [email])).toHaveLength(0);

    // демо-покупатель уже есть — письмо с кодом не уходит
    await page.context().clearCookies();
    await page.goto("/register");
    await page.waitForLoadState("networkidle");
    await fillSignup(page, { name: "Двойник", email: "user@techstore.ru", password: "secret123" });
    await page.getByRole("button", { name: "Получить код" }).click();
    await expect(page.getByText("Этот email уже зарегистрирован")).toBeVisible();
    expect(await sql("select 1 from pending_signups where email = 'user@techstore.ru'")).toHaveLength(0);
  });

  test("без заявки страница кода предлагает начать заново", async ({ page }) => {
    await page.goto("/register/confirm");
    await expect(page.getByRole("heading", { name: "Заявка не найдена" })).toBeVisible();
    await expect(page.getByRole("link", { name: "К регистрации →" })).toBeVisible();
  });
});
