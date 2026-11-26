import "server-only";
import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { db, schema } from "@/db";
import { recordAuthEvent } from "@/lib/audit";
import { mergeGuestCart } from "@/lib/cart";
import { safeNext } from "@/lib/safe-next";
import { createSession } from "@/lib/session";
import { SIGNUP_COOKIE, SIGNUP_COOKIE_PATH, SIGNUP_TTL_SECONDS, signPendingSignup } from "@/lib/signup-token";
import type { YandexProfile } from "@/lib/yandex";

/**
 * Что делать после того, как Яндекс подтвердил человека — общее для входа по ссылке и официальной кнопки:
 * 1) уже входил через Яндекс — входим; 2) есть аккаунт с этой почтой — привязываем и входим;
 * 3) новый покупатель — аккаунта ещё нет, ведём на выбор возраста и согласий (/register/yandex).
 * Возвращает адрес, куда отправить человека, или "staff" — сотрудники входят только по паролю.
 */
export async function completeYandexLogin(profile: YandexProfile, next: string | null | undefined): Promise<string | "staff"> {
  let user = await db.query.users.findFirst({ where: eq(schema.users.yandexId, profile.id) });
  // Сотрудники входят только по паролю: аккаунт Яндекса с той же почтой не должен открывать админку
  if (user && user.role !== "CUSTOMER") return "staff";
  if (!user) {
    const byEmail = await db.query.users.findFirst({ where: eq(schema.users.email, profile.email) });
    if (byEmail && byEmail.role !== "CUSTOMER") return "staff";
    if (byEmail) {
      // Яндекс подтвердил, что почта принадлежит этому человеку
      [user] = await db
        .update(schema.users)
        .set({ yandexId: profile.id, emailVerifiedAt: byEmail.emailVerifiedAt ?? new Date() })
        .where(eq(schema.users.id, byEmail.id))
        .returning();
    }
  }

  if (!user) {
    const token = await signPendingSignup({
      yandexId: profile.id,
      email: profile.email,
      name: profile.name ?? "",
      next: safeNext(next, ""),
    });
    (await cookies()).set(SIGNUP_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: SIGNUP_COOKIE_PATH,
      maxAge: SIGNUP_TTL_SECONDS,
    });
    return "/register/yandex";
  }

  await createSession({ userId: user.id, role: user.role, sv: user.sessionVersion });
  await mergeGuestCart(user.id);
  await recordAuthEvent("LOGIN", user.email, user.id);
  return safeNext(next, "/account");
}
