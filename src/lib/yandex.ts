import "server-only";
import { createHash, randomBytes } from "node:crypto";

/*
  Вход через Яндекс ID по OAuth 2.0: код подтверждения + PKCE (S256).
  Яндекс — российская система авторизации, её можно использовать по ч. 10 ст. 8 закона № 149-ФЗ;
  вход через Google с 7 июля 2026 года запрещён (199-ФЗ, ст. 13.55 КоАП).

  Ключи — в .env: YANDEX_CLIENT_ID и YANDEX_CLIENT_SECRET (oauth.yandex.ru → «Создать приложение»).
  Доступы приложения: «Доступ к адресу электронной почты» (login:email) и «Доступ к логину, имени и фамилии, полу» (login:info).
  Адрес возврата, который нужно прописать в приложении: {APP_URL}/api/auth/yandex/callback

  Берём у Яндекса только id, почту и имя. Токен Яндекса нигде не сохраняется.
*/

const AUTH_URL = "https://oauth.yandex.com/authorize";
const TOKEN_URL = "https://oauth.yandex.com/token";
const INFO_URL = "https://login.yandex.ru/info?format=json";
const SCOPE = "login:email login:info";

export const OAUTH_COOKIE = "ts_yandex_oauth";
export const OAUTH_COOKIE_PATH = "/api/auth/yandex";

export function yandexEnabled() {
  return Boolean(process.env.YANDEX_CLIENT_ID && process.env.YANDEX_CLIENT_SECRET);
}

export function redirectUri() {
  const base = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
  return `${base}/api/auth/yandex/callback`;
}

/** Ссылка на страницу Яндекс ID + то, что нужно запомнить до возврата */
export function startYandexAuth() {
  const state = randomBytes(16).toString("base64url");
  const verifier = randomBytes(32).toString("base64url"); // 43 символа — минимум по RFC 7636
  const challenge = createHash("sha256").update(verifier).digest("base64url");

  const url = new URL(AUTH_URL);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", process.env.YANDEX_CLIENT_ID!);
  url.searchParams.set("redirect_uri", redirectUri());
  url.searchParams.set("scope", SCOPE);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  return { url, state, verifier };
}

export type YandexProfile = { id: string; email: string; name: string | null };

type YandexInfo = {
  id?: string;
  default_email?: string;
  emails?: string[];
  real_name?: string;
  display_name?: string;
  first_name?: string;
  last_name?: string;
};

/** Меняем код на токен и спрашиваем у Яндекса id, почту и имя */
export async function finishYandexAuth(code: string, verifier: string): Promise<YandexProfile> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      client_id: process.env.YANDEX_CLIENT_ID!,
      client_secret: process.env.YANDEX_CLIENT_SECRET!,
    }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Yandex token: ${res.status} ${await res.text()}`);
  const { access_token } = (await res.json()) as { access_token?: string };
  if (!access_token) throw new Error("Яндекс не вернул access_token");

  const info = await fetch(INFO_URL, { headers: { Authorization: `OAuth ${access_token}` }, cache: "no-store" });
  if (!info.ok) throw new Error(`Yandex info: ${info.status} ${await info.text()}`);
  const data = (await info.json()) as YandexInfo;

  const email = (data.default_email ?? data.emails?.[0])?.trim().toLowerCase();
  if (!data.id || !email) throw new Error("Яндекс не передал id или почту — проверьте доступ login:email у приложения");
  const fullName = [data.first_name, data.last_name].filter(Boolean).join(" ").trim();
  return { id: String(data.id), email, name: data.real_name?.trim() || fullName || data.display_name?.trim() || null };
}
