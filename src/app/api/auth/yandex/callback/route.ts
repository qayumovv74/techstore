import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { db, schema } from "@/db";
import { finishYandexAuth, OAUTH_COOKIE, OAUTH_COOKIE_PATH, type YandexProfile } from "@/lib/yandex";
import { createSession } from "@/lib/session";
import { mergeGuestCart } from "@/lib/cart";
import { recordAuthEvent } from "@/lib/audit";
import { safeNext } from "@/lib/safe-next";
import { SIGNUP_COOKIE, SIGNUP_COOKIE_PATH, SIGNUP_TTL_SECONDS, signPendingSignup } from "@/lib/signup-token";

type Saved = { state: string; verifier: string; next: string };

export async function GET(req: NextRequest) {
  const clearOauth = (res: NextResponse) => {
    res.cookies.delete({ name: OAUTH_COOKIE, path: OAUTH_COOKIE_PATH });
    return res;
  };
  const fail = (reason: string) => {
    const url = new URL("/login", req.url);
    url.searchParams.set("oauth", reason);
    return clearOauth(NextResponse.redirect(url));
  };

  const params = req.nextUrl.searchParams;
  if (params.get("error")) return fail("denied"); // пользователь нажал «Отмена» на странице Яндекса

  let saved: Saved | null = null;
  try {
    saved = JSON.parse(req.cookies.get(OAUTH_COOKIE)?.value ?? "null");
  } catch {
    saved = null;
  }
  const code = params.get("code");
  if (!saved || !code || params.get("state") !== saved.state) return fail("state");

  let profile: YandexProfile;
  try {
    profile = await finishYandexAuth(code, saved.verifier);
  } catch (e) {
    console.error("[yandex]", e);
    return fail("error");
  }

  // 1) уже входил через Яндекс  2) есть аккаунт с этой почтой — привязываем  3) новый покупатель
  let user = await db.query.users.findFirst({ where: eq(schema.users.yandexId, profile.id) });
  // Сотрудники входят только по паролю: аккаунт Яндекса с той же почтой не должен открывать админку
  if (user && user.role !== "CUSTOMER") return fail("staff");
  if (!user) {
    const byEmail = await db.query.users.findFirst({ where: eq(schema.users.email, profile.email) });
    if (byEmail && byEmail.role !== "CUSTOMER") return fail("staff");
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
    // Новый покупатель: аккаунт появится после выбора возраста и согласий на /register/yandex
    const token = await signPendingSignup({
      yandexId: profile.id,
      email: profile.email,
      name: profile.name ?? "",
      next: safeNext(saved.next, ""),
    });
    const res = NextResponse.redirect(new URL("/register/yandex", req.url));
    res.cookies.set(SIGNUP_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: SIGNUP_COOKIE_PATH,
      maxAge: SIGNUP_TTL_SECONDS,
    });
    return clearOauth(res);
  }

  await createSession({ userId: user.id, role: user.role, sv: user.sessionVersion });
  await mergeGuestCart(user.id);
  await recordAuthEvent("LOGIN", user.email, user.id);

  const fallback = user.role === "CUSTOMER" ? "/account" : "/admin";
  return clearOauth(NextResponse.redirect(new URL(safeNext(saved.next, fallback), req.url)));
}
