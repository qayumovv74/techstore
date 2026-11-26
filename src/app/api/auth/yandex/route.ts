import { NextResponse, type NextRequest } from "next/server";
import { OAUTH_COOKIE, OAUTH_COOKIE_PATH, startYandexAuth, yandexEnabled } from "@/lib/yandex";
import { safeNext } from "@/lib/safe-next";

/** /api/auth/yandex?next=/checkout — уходим на страницу Яндекс ID */
export async function GET(req: NextRequest) {
  const next = safeNext(req.nextUrl.searchParams.get("next"), "");
  if (!yandexEnabled()) {
    const back = new URL("/login", req.url);
    back.searchParams.set("oauth", "off");
    return NextResponse.redirect(back);
  }

  const { url, state, verifier } = startYandexAuth();
  const res = NextResponse.redirect(url);
  // state и verifier живут 10 минут и видны только обработчику возврата
  res.cookies.set(OAUTH_COOKIE, JSON.stringify({ state, verifier, next }), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: OAUTH_COOKIE_PATH,
    maxAge: 600,
  });
  return res;
}
