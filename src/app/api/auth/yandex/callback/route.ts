import { NextResponse, type NextRequest } from "next/server";
import { finishYandexAuth, OAUTH_COOKIE, OAUTH_COOKIE_PATH, type YandexProfile } from "@/lib/yandex";
import { completeYandexLogin } from "@/lib/yandex-login";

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

  const target = await completeYandexLogin(profile, saved.next);
  if (target === "staff") return fail("staff");
  return clearOauth(NextResponse.redirect(new URL(target, req.url)));
}
