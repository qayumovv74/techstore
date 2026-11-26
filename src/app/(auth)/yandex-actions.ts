"use server";

import { fetchYandexProfile, yandexButtonConfig } from "@/lib/yandex";
import { completeYandexLogin } from "@/lib/yandex-login";
import { limitByIp, tooManyMessage } from "@/lib/rate-limit";

export type YandexTokenResult = { redirect: string } | { error: string };

/**
 * Вход по официальной кнопке Яндекс ID: Яндекс отдал браузеру токен, браузер прислал его сюда.
 * Токену из браузера не верим на слово — спрашиваем у Яндекса, кто это и какому приложению выдан токен.
 * Сам токен нигде не сохраняется.
 */
export async function signInWithYandexToken(accessToken: unknown, next: unknown): Promise<YandexTokenResult> {
  if (!yandexButtonConfig()) return { error: "Вход через Яндекс ID сейчас недоступен." };
  const byIp = await limitByIp("login");
  if (!byIp.ok) return { error: tooManyMessage(byIp.retryAfter) };
  if (typeof accessToken !== "string" || !/^[\w.\-~+/=]{20,2000}$/.test(accessToken)) return { error: "Яндекс не передал данные входа. Попробуйте ещё раз." };

  try {
    const profile = await fetchYandexProfile(accessToken, true);
    const target = await completeYandexLogin(profile, typeof next === "string" ? next : null);
    if (target === "staff") return { error: "Сотрудники входят только по почте и паролю." };
    return { redirect: target };
  } catch (e) {
    console.error("[yandex button]", e);
    return { error: "Яндекс не подтвердил вход. Попробуйте ещё раз чуть позже." };
  }
}
