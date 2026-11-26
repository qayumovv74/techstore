"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { CONSENT_COOKIE, CONSENT_MAX_AGE, CONSENT_NECESSARY } from "@/lib/cookie-consent";

/** «Понятно» в баннере: запоминаем выбор на 12 месяцев, баннер больше не показываем */
export async function acceptNecessaryCookies() {
  (await cookies()).set(CONSENT_COOKIE, CONSENT_NECESSARY, {
    path: "/",
    maxAge: CONSENT_MAX_AGE,
    sameSite: "lax",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
  });
  revalidatePath("/", "layout"); // баннер стоит в общем макете — перерисовываем все страницы
}

/** «Сбросить выбор» в настройках cookie: баннер покажется снова */
export async function resetCookieChoice() {
  (await cookies()).delete(CONSENT_COOKIE);
  revalidatePath("/", "layout");
}
