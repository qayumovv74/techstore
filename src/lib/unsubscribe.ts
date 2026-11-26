/**
 * Ссылка «Отписаться» в письмах с новостями: работает в один клик и без входа в аккаунт.
 * В ссылке id пользователя и подпись HMAC от него — подделать ссылку для чужого адреса нельзя,
 * а хранить отдельный токен в базе не нужно.
 *
 * Без "server-only": e2e-тест собирает такую ссылку сам и проверяет, что отписка срабатывает.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

function secret(value = process.env.SESSION_SECRET) {
  if (!value || value.length < 32) throw new Error("SESSION_SECRET не задан или короче 32 символов");
  return value;
}

export function unsubscribeToken(userId: string, key?: string) {
  return createHmac("sha256", secret(key)).update(`unsubscribe:${userId}`).digest("base64url");
}

export function isValidUnsubscribeToken(userId: string, token: string) {
  const expected = Buffer.from(unsubscribeToken(userId));
  const given = Buffer.from(token);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Полная ссылка для письма: {сайт}/api/unsubscribe?u=…&t=… */
export function unsubscribeUrl(base: string, userId: string, key?: string) {
  const url = new URL("/api/unsubscribe", base);
  url.searchParams.set("u", userId);
  url.searchParams.set("t", unsubscribeToken(userId, key));
  return url.toString();
}
