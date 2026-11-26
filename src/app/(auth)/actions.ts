"use server";

import { eq, or } from "drizzle-orm";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db, schema } from "@/db";
import { createSession, deleteSession } from "@/lib/session";
import { mergeGuestCart } from "@/lib/cart";
import { recordAuthEvent } from "@/lib/audit";
import { hashPassword, needsRehash, unusablePasswordHash, verifyPassword } from "@/lib/password";
import { isLoginLocked, LOCK_MINUTES } from "@/lib/login-guard";
import { limitByIp, tooManyMessage } from "@/lib/rate-limit";
import { checkPendingCode, deletePendingSignup, devCodeFor, PENDING_COOKIE, PENDING_COOKIE_PATH, resendPendingCode, startPendingSignup } from "@/lib/signup-code";
import { loginSchema, readSignupConsents, registerSchema, signupConsentsSchema, type FormState } from "@/lib/validation";
import { safeNext } from "@/lib/safe-next";
import { recordConsents, type ConsentEntry } from "@/lib/consents";
import { CONSENT_VERSION } from "@/content/legal";
import { readPendingSignup, SIGNUP_COOKIE, SIGNUP_COOKIE_PATH } from "@/lib/signup-token";

export async function login(_prev: FormState, formData: FormData): Promise<FormState> {
  const raw = { email: String(formData.get("email") ?? ""), password: String(formData.get("password") ?? "") };
  const parsed = loginSchema.safeParse(raw);
  if (!parsed.success) {
    return { fieldErrors: parsed.error.flatten().fieldErrors, values: { email: raw.email } };
  }
  const values = { email: raw.email };

  const byIp = await limitByIp("login");
  if (!byIp.ok) return { error: tooManyMessage(byIp.retryAfter), values };
  // проверяем до сверки пароля: во время блокировки даже верный пароль не пускает
  if (await isLoginLocked(parsed.data.email)) {
    return {
      error: `Слишком много неудачных попыток. Подождите ${LOCK_MINUTES} минут или восстановите пароль.`,
      values,
    };
  }

  const user = await db.query.users.findFirst({ where: eq(schema.users.email, parsed.data.email) });
  const ok = await verifyPassword(parsed.data.password, user?.passwordHash);
  if (!user || !ok) {
    await recordAuthEvent("LOGIN_FAILED", parsed.data.email, user?.id ?? null);
    return { error: "Неверный email или пароль", values };
  }

  // старый bcrypt-хеш или устаревшие параметры — пересчитываем, пока пароль у нас в руках
  if (needsRehash(user.passwordHash)) {
    await db
      .update(schema.users)
      .set({ passwordHash: await hashPassword(parsed.data.password) })
      .where(eq(schema.users.id, user.id));
  }

  // галочка «Запомнить меня»: без неё сессия живёт до закрытия браузера
  await createSession(
    { userId: user.id, role: user.role, sv: user.sessionVersion },
    { remember: formData.get("remember") === "on" },
  );
  await mergeGuestCart(user.id);
  await recordAuthEvent("LOGIN", user.email, user.id);
  const fallback = user.role === "CUSTOMER" ? "/account" : "/admin";
  redirect(safeNext(formData.get("next"), fallback));
}

/** Согласия, которые человек отметил при регистрации */
function signupEntries(ageGroup: "ADULT" | "TEEN", marketing: boolean): ConsentEntry[] {
  const entries: ConsentEntry[] = [{ kind: "PERSONAL_DATA", granted: true }];
  if (ageGroup === "TEEN") entries.push({ kind: "PARENTAL", granted: true });
  if (marketing) entries.push({ kind: "MARKETING", granted: true });
  return entries;
}

export async function register(_prev: FormState, formData: FormData): Promise<FormState> {
  const raw = {
    name: String(formData.get("name") ?? ""),
    email: String(formData.get("email") ?? ""),
    password: String(formData.get("password") ?? ""),
  };
  const choices = readSignupConsents(formData);
  // галочки возвращаем такими, какими их поставил человек, — сами ничего не отмечаем
  const values = { name: raw.name, email: raw.email, ...choices };
  const parsed = registerSchema.safeParse(raw);
  const agreed = signupConsentsSchema.safeParse(choices);
  if (!parsed.success || !agreed.success) {
    return {
      fieldErrors: {
        ...(parsed.success ? {} : parsed.error.flatten().fieldErrors),
        ...(agreed.success ? {} : agreed.error.flatten().fieldErrors),
      },
      values,
    };
  }
  // младше 14 сюда не доходит: схема не пропускает CHILD
  const ageGroup = agreed.data.ageGroup as "ADULT" | "TEEN";

  const byIp = await limitByIp("register");
  if (!byIp.ok) return { error: tooManyMessage(byIp.retryAfter), values };

  const taken = await db.query.users.findFirst({ where: eq(schema.users.email, parsed.data.email), columns: { id: true } });
  if (taken) return { fieldErrors: { email: ["Этот email уже зарегистрирован"] }, values };

  // Аккаунта ещё нет: сохраняем заявку и шлём 6-значный код. Аккаунт появится после ввода кода
  const pending = await startPendingSignup({
    email: parsed.data.email,
    name: parsed.data.name,
    passwordHash: await hashPassword(parsed.data.password),
    ageGroup,
    marketingOptIn: agreed.data.marketing === "on",
    next: safeNext(formData.get("next"), "") || null,
  });
  if (pending.waitSeconds) {
    return { error: `Код на эту почту только что отправили. Новый можно запросить через ${pending.waitSeconds} с.`, values };
  }
  if (pending.mailFailed) return { error: "Не получилось отправить письмо с кодом. Попробуйте ещё раз через минуту.", values };

  (await cookies()).set(PENDING_COOKIE, pending.id!, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: PENDING_COOKIE_PATH,
    maxAge: 24 * 3600, // сама заявка живёт 15 минут, cookie — чтобы показать «код истёк», а не пустую страницу
  });
  redirect("/register/confirm");
}

/** at — время ответа сервера: по нему форма понимает, что новее — ошибка ввода или «отправили новый код» */
export type CodeState = FormState & { gone?: boolean; sent?: boolean; message?: string; at?: number; devCode?: string; waitSeconds?: number };

/** Ввод кода из письма: код верный — создаём подтверждённый аккаунт, записываем согласия и входим */
export async function confirmSignupCode(_prev: CodeState, formData: FormData): Promise<CodeState> {
  const byIp = await limitByIp("signupCode");
  if (!byIp.ok) return { error: tooManyMessage(byIp.retryAfter), at: Date.now() };

  const jar = await cookies();
  const id = jar.get(PENDING_COOKIE)?.value ?? "";
  const checked = await checkPendingCode(id, String(formData.get("code") ?? ""));
  if (!checked.ok) return { error: checked.error, gone: checked.gone, at: Date.now() };
  const p = checked.pending;

  const user = await db.transaction(async (tx) => {
    // пока человек вводил код, аккаунт с этой почтой мог появиться (например, через Яндекс ID)
    const [created] = await tx
      .insert(schema.users)
      .values({
        name: p.name,
        email: p.email,
        passwordHash: p.passwordHash,
        emailVerifiedAt: new Date(), // код из письма и есть подтверждение почты
        ageGroup: p.ageGroup,
        marketingOptIn: p.marketingOptIn,
        consentVersion: CONSENT_VERSION,
      })
      .onConflictDoNothing({ target: schema.users.email })
      .returning({ id: schema.users.id, role: schema.users.role, sv: schema.users.sessionVersion });
    if (created) await recordConsents(created.id, "register", signupEntries(p.ageGroup, p.marketingOptIn), tx);
    return created;
  });
  await deletePendingSignup(p.id);
  jar.delete({ name: PENDING_COOKIE, path: PENDING_COOKIE_PATH });
  if (!user) return { error: "Аккаунт с этой почтой уже есть — войдите.", gone: true, at: Date.now() };

  await createSession({ userId: user.id, role: user.role, sv: user.sv });
  await mergeGuestCart(user.id);
  await recordAuthEvent("REGISTER", p.email, user.id);
  redirect(safeNext(p.next, "/account"));
}

/** «Отправить код ещё раз» — не чаще раза в минуту и не больше 5 писем на заявку */
export async function resendSignupCode(): Promise<CodeState> {
  const byIp = await limitByIp("verifyEmail");
  if (!byIp.ok) return { error: tooManyMessage(byIp.retryAfter), at: Date.now() };
  const id = (await cookies()).get(PENDING_COOKIE)?.value ?? "";
  const r = await resendPendingCode(id);
  if (!r.ok) return { error: r.error, gone: r.gone, waitSeconds: r.waitSeconds, at: Date.now() };
  return { sent: true, message: "Отправили новый код. Прежний больше не действует.", at: Date.now(), devCode: devCodeFor(id) };
}

/**
 * Первый вход через Яндекс ID: имя и почта уже пришли от Яндекса (подписанная cookie ts_signup),
 * здесь человек выбирает возраст и ставит галочки — и только тогда появляется аккаунт.
 */
export async function completeYandexSignup(_prev: FormState, formData: FormData): Promise<FormState> {
  const jar = await cookies();
  const pending = await readPendingSignup(jar.get(SIGNUP_COOKIE)?.value);
  if (!pending) redirect("/login?oauth=state");

  const name = String(formData.get("name") ?? "");
  const choices = readSignupConsents(formData);
  const values = { name, ...choices };
  const parsedName = registerSchema.shape.name.safeParse(name);
  const agreed = signupConsentsSchema.safeParse(choices);
  if (!parsedName.success || !agreed.success) {
    return {
      fieldErrors: {
        ...(parsedName.success ? {} : { name: parsedName.error.issues.map((i) => i.message) }),
        ...(agreed.success ? {} : agreed.error.flatten().fieldErrors),
      },
      values,
    };
  }
  const ageGroup = agreed.data.ageGroup as "ADULT" | "TEEN";
  const marketing = agreed.data.marketing === "on";

  const byIp = await limitByIp("register");
  if (!byIp.ok) return { error: tooManyMessage(byIp.retryAfter), values };

  // пока человек заполнял форму, аккаунт с этой почтой или этим Яндекс ID мог появиться — не плодим дубли
  const taken = await db.query.users.findFirst({
    where: or(eq(schema.users.email, pending.email), eq(schema.users.yandexId, pending.yandexId)),
    columns: { id: true },
  });
  if (taken) {
    jar.delete({ name: SIGNUP_COOKIE, path: SIGNUP_COOKIE_PATH });
    return { error: "Аккаунт с этой почтой уже есть. Войдите через Яндекс ID ещё раз или по почте и паролю.", values };
  }

  // пароля нет: случайный хеш, задать свой можно через «Забыли пароль?»
  const passwordHash = await unusablePasswordHash();
  const user = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(schema.users)
      .values({
        name: parsedName.data,
        email: pending.email,
        passwordHash,
        yandexId: pending.yandexId,
        emailVerifiedAt: new Date(), // почту подтвердил Яндекс
        ageGroup,
        marketingOptIn: marketing,
        consentVersion: CONSENT_VERSION,
      })
      .returning({ id: schema.users.id, role: schema.users.role, sv: schema.users.sessionVersion });
    await recordConsents(created.id, "yandex", signupEntries(ageGroup, marketing), tx);
    return created;
  });

  jar.delete({ name: SIGNUP_COOKIE, path: SIGNUP_COOKIE_PATH });
  await createSession({ userId: user.id, role: user.role, sv: user.sv });
  await mergeGuestCart(user.id);
  await recordAuthEvent("REGISTER", pending.email, user.id);
  redirect(safeNext(pending.next, "/account"));
}

export async function logout() {
  await deleteSession();
  redirect("/");
}
