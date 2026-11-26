/**
 * Первый вход через Яндекс ID. Аккаунт не создаётся сразу: сначала человек выбирает возраст
 * и ставит галочки согласий. До этого имя и почта от Яндекса лежат в подписанной cookie на 30 минут —
 * в базу ничего не пишется, и если человек передумал, от него не остаётся данных.
 *
 * Ключ выведен из SESSION_SECRET, но отличается от ключа сессии: такой токен нельзя подсунуть
 * вместо cookie сессии, и наоборот.
 *
 * Без "server-only": e2e-тест подписывает такой токен сам, чтобы проверить регистрацию без настоящего Яндекса.
 */
import { createHash } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";

export const SIGNUP_COOKIE = "ts_signup";
export const SIGNUP_COOKIE_PATH = "/register";
export const SIGNUP_TTL_SECONDS = 30 * 60;

export type PendingSignup = { yandexId: string; email: string; name: string; next: string };

function key(secret = process.env.SESSION_SECRET) {
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET не задан или короче 32 символов");
  return createHash("sha256").update(`yandex-signup:${secret}`).digest();
}

export function signPendingSignup(data: PendingSignup, secret?: string) {
  return new SignJWT({ ...data, purpose: "yandex-signup" })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SIGNUP_TTL_SECONDS}s`)
    .sign(key(secret));
}

export async function readPendingSignup(token: string | undefined): Promise<PendingSignup | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"] });
    if (payload.purpose !== "yandex-signup" || typeof payload.yandexId !== "string" || typeof payload.email !== "string") return null;
    return {
      yandexId: payload.yandexId,
      email: payload.email,
      name: typeof payload.name === "string" ? payload.name : "",
      next: typeof payload.next === "string" ? payload.next : "",
    };
  } catch {
    return null; // истёк, подделан или битый
  }
}
