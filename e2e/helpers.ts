import { expect, type Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { Client } from "pg";

/** Перец паролей для тестовой базы: и сид, и тестовый сервер должны хешировать одинаково */
export const E2E_PEPPER = "techstore-e2e-pepper-only-for-tests-0000";

export const TEST_DB = "postgres://techstore:techstore@localhost:5432/techstore_test";

/** Значение из .env без загрузки всего файла в окружение тестов */
export function envFileValue(name: string) {
  if (!existsSync(".env")) return undefined;
  const line = readFileSync(".env", "utf8").split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  return line?.slice(name.length + 1).trim().replace(/^["']|["']$/g, "");
}

/** SESSION_SECRET тестового сервера: из окружения (CI) или из .env (локально) */
export function sessionSecret() {
  const secret = process.env.SESSION_SECRET ?? envFileValue("SESSION_SECRET");
  if (!secret) throw new Error("SESSION_SECRET не найден ни в окружении, ни в .env");
  return secret;
}

/** Запрос к тестовой базе — проверить, что записалось */
export async function sql<T = Record<string, unknown>>(query: string, params: unknown[] = []) {
  const c = new Client(TEST_DB);
  await c.connect();
  try {
    return (await c.query(query, params)).rows as T[];
  } finally {
    await c.end();
  }
}

/**
 * Заполняет форму регистрации по почте: имя, почта, пароль, возраст и согласие на обработку данных.
 * Галочки на сайте по умолчанию пустые — ставим их, как это сделал бы человек.
 */
export async function fillSignup(
  page: Page,
  { name, email, password, age = "18 лет и старше", marketing = false }: { name: string; email: string; password: string; age?: string; marketing?: boolean },
) {
  await page.getByLabel("Имя").filter({ visible: true }).fill(name);
  await page.getByLabel("Email").filter({ visible: true }).fill(email);
  await page.getByLabel("Пароль").filter({ visible: true }).fill(password);
  await page.getByLabel(age).check();
  await page.getByRole("checkbox", { name: /согласие на обработку персональных данных/ }).check();
  if (marketing) await page.getByRole("checkbox", { name: /новости и скидки/i }).check();
}

/**
 * Отправляет заполненную форму регистрации и вводит 6-значный код.
 * В тестах SMTP не настроен, поэтому код виден на странице (как в режиме разработки).
 * waitFor — куда должен попасть человек после кода (по умолчанию в кабинет).
 */
export async function finishSignup(page: Page, waitFor: string | RegExp = "**/account") {
  await page.getByRole("button", { name: "Получить код" }).filter({ visible: true }).click();
  await page.waitForURL("**/register/confirm");
  const code = (await page.getByTestId("dev-code").textContent())!.trim();
  await page.getByLabel("Код из письма").fill(code);
  await page.getByRole("button", { name: "Подтвердить и создать аккаунт" }).click();
  await page.waitForURL(waitFor);
}

/**
 * Подтверждение почты как у живого человека: в кабинете «Отправить письмо ещё раз»,
 * ссылка из письма (в тестах письма не уходят, ссылка видна на странице), кнопка «Подтвердить».
 */
export async function confirmEmail(page: Page) {
  await page.goto("/account");
  const notice = page.getByRole("region", { name: "Подтверждение почты" });
  await notice.getByRole("button", { name: "Отправить письмо ещё раз" }).click();
  await notice.getByRole("link", { name: /Подтвердить почту/ }).click();
  await page.waitForURL(/\/verify-email\?token=/);
  await page.getByRole("button", { name: "Подтвердить почту" }).click();
  await page.waitForURL(/\/account\?verified=1/);
  await expect(page.getByText("Подтвердите почту")).toHaveCount(0);
}
