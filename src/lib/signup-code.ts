/**
 * Регистрация по почте с 6-значным кодом. Аккаунт появляется только после ввода кода:
 * до этого данные формы лежат в pending_signups (15 минут, 5 попыток, повторная отправка не чаще раза в минуту).
 *
 * Код хранится только как HMAC с SESSION_SECRET: шесть цифр легко перебрать по простому хешу,
 * а без секрета сервера — нельзя. Сравнение — за одинаковое время.
 */
import "server-only";
import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { eq, lt } from "drizzle-orm";
import { db, schema } from "@/db";
import type { AgeGroup } from "@/db/schema";
import { mailIsReal, sendMail } from "@/lib/mail";
import { signupCodeMail } from "@/lib/mail/templates";

export const PENDING_COOKIE = "ts_pending";
export const PENDING_COOKIE_PATH = "/register";
export const CODE_TTL_MINUTES = 15;
export const MAX_ATTEMPTS = 5;
export const MAX_SENDS = 5;
export const RESEND_AFTER_SECONDS = 60;

const { pendingSignups } = schema;

function key() {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET не задан или короче 32 символов");
  return secret;
}

const hashCode = (id: string, code: string) => createHmac("sha256", key()).update(`signup:${id}:${code}`).digest("hex");
const newCode = () => randomInt(0, 1_000_000).toString().padStart(6, "0");

/*
  Пока SMTP не настроен (разработка и e2e-тесты), код показываем прямо на странице, как раньше ссылку из письма.
  Хранится только в памяти процесса и только вне продакшена — в базе кода в открытом виде нет никогда.
*/
const devCodes: Map<string, string> = ((globalThis as { __signupDevCodes?: Map<string, string> }).__signupDevCodes ??= new Map());
const showDevCode = () => !mailIsReal() && process.env.NODE_ENV !== "production";

export function devCodeFor(id: string) {
  return showDevCode() ? devCodes.get(id) : undefined;
}

async function sendCode(id: string, email: string, name: string, code: string) {
  if (showDevCode()) devCodes.set(id, code);
  const m = signupCodeMail(name, code, CODE_TTL_MINUTES);
  return sendMail(email, m.subject, m.html, m.text);
}

export type PendingInput = {
  email: string;
  name: string;
  passwordHash: string;
  ageGroup: AgeGroup;
  marketingOptIn: boolean;
  next: string | null;
};

/**
 * Новая заявка (прежняя на эту почту заменяется) и письмо с кодом.
 * waitSeconds — код на эту почту отправляли меньше минуты назад: второе письмо не шлём.
 */
export async function startPendingSignup(input: PendingInput): Promise<{ id?: string; waitSeconds?: number; mailFailed?: boolean }> {
  // заявки, по которым код так и не ввели, убираем по ходу дела
  await db.delete(pendingSignups).where(lt(pendingSignups.expiresAt, new Date(Date.now() - 24 * 3_600_000)));

  const existing = await db.query.pendingSignups.findFirst({ where: eq(pendingSignups.email, input.email) });
  if (existing) {
    const wait = Math.ceil((existing.lastSentAt.getTime() + RESEND_AFTER_SECONDS * 1000 - Date.now()) / 1000);
    if (wait > 0) return { waitSeconds: wait };
  }

  const id = randomUUID();
  const code = newCode();
  await db.transaction(async (tx) => {
    await tx.delete(pendingSignups).where(eq(pendingSignups.email, input.email));
    await tx.insert(pendingSignups).values({
      id,
      ...input,
      codeHash: hashCode(id, code),
      expiresAt: new Date(Date.now() + CODE_TTL_MINUTES * 60_000),
    });
  });
  if (existing) devCodes.delete(existing.id);

  const sent = await sendCode(id, input.email, input.name, code);
  return sent.ok ? { id } : { id, mailFailed: true };
}

export async function getPendingSignup(id: string | undefined) {
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  return (await db.query.pendingSignups.findFirst({ where: eq(pendingSignups.id, id) })) ?? null;
}

export type PendingSignup = NonNullable<Awaited<ReturnType<typeof getPendingSignup>>>;

/** Через сколько секунд можно запросить новый код */
export function resendWaitSeconds(row: Pick<PendingSignup, "lastSentAt">) {
  return Math.max(0, Math.ceil((row.lastSentAt.getTime() + RESEND_AFTER_SECONDS * 1000 - Date.now()) / 1000));
}

/** Проверка кода. Неверный код тратит попытку; после пятой нужен новый код */
export async function checkPendingCode(id: string, code: string): Promise<{ ok: true; pending: PendingSignup } | { ok: false; error: string; gone?: boolean }> {
  const clean = code.replace(/\D/g, "");
  if (clean.length !== 6) return { ok: false, error: "Введите 6 цифр из письма" };

  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(pendingSignups).where(eq(pendingSignups.id, id)).for("update");
    if (!row) return { ok: false as const, error: "Заявка устарела. Заполните форму регистрации ещё раз.", gone: true };
    if (row.expiresAt < new Date()) return { ok: false as const, error: "Код истёк. Отправьте новый — кнопка ниже." };
    if (row.attempts >= MAX_ATTEMPTS) return { ok: false as const, error: "Попытки закончились. Отправьте новый код — кнопка ниже." };

    const expected = Buffer.from(row.codeHash, "hex");
    const given = Buffer.from(hashCode(row.id, clean), "hex");
    if (!timingSafeEqual(expected, given)) {
      await tx.update(pendingSignups).set({ attempts: row.attempts + 1 }).where(eq(pendingSignups.id, id));
      const left = MAX_ATTEMPTS - row.attempts - 1;
      return {
        ok: false as const,
        error: left > 0 ? `Неверный код. Осталось попыток: ${left}.` : "Неверный код, попытки закончились. Отправьте новый код — кнопка ниже.",
      };
    }
    return { ok: true as const, pending: row };
  });
}

/** Новый код по той же заявке: попытки обнуляются, 15 минут отсчитываются заново */
export async function resendPendingCode(id: string): Promise<{ ok: boolean; error?: string; waitSeconds?: number; gone?: boolean }> {
  const row = await getPendingSignup(id);
  if (!row) return { ok: false, gone: true, error: "Заявка устарела. Заполните форму регистрации ещё раз." };
  const wait = resendWaitSeconds(row);
  if (wait > 0) return { ok: false, waitSeconds: wait, error: `Новый код можно запросить через ${wait} с.` };
  if (row.sends >= MAX_SENDS) return { ok: false, error: "Мы уже отправили 5 писем. Проверьте папку «Спам» или заполните форму заново через 15 минут." };

  const code = newCode();
  await db
    .update(pendingSignups)
    .set({
      codeHash: hashCode(row.id, code),
      attempts: 0,
      sends: row.sends + 1,
      lastSentAt: new Date(),
      expiresAt: new Date(Date.now() + CODE_TTL_MINUTES * 60_000),
    })
    .where(eq(pendingSignups.id, row.id));
  const sent = await sendCode(row.id, row.email, row.name, code);
  return sent.ok ? { ok: true } : { ok: false, error: "Не получилось отправить письмо. Попробуйте ещё раз через минуту." };
}

export async function deletePendingSignup(id: string) {
  devCodes.delete(id);
  await db.delete(pendingSignups).where(eq(pendingSignups.id, id));
}
