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
import { sendVerificationEmail } from "@/lib/email-verification";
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
  const marketing = agreed.data.marketing === "on";

  const byIp = await limitByIp("register");
  if (!byIp.ok) return { error: tooManyMessage(byIp.retryAfter), values };

  const passwordHash = await hashPassword(parsed.data.password);
  const user = await db.transaction(async (tx) => {
    // Роль всегда CUSTOMER: повысить может только админ
    const [created] = await tx
      .insert(schema.users)
      .values({
        name: parsed.data.name,
        email: parsed.data.email,
        passwordHash,
        ageGroup,
        marketingOptIn: marketing,
        consentVersion: CONSENT_VERSION,
      })
      .onConflictDoNothing({ target: schema.users.email })
      .returning({ id: schema.users.id, role: schema.users.role, sv: schema.users.sessionVersion });
    if (created) await recordConsents(created.id, "register", signupEntries(ageGroup, marketing), tx);
    return created;
  });

  if (!user) {
    return { fieldErrors: { email: ["Этот email уже зарегистрирован"] }, values };
  }

  await createSession({ userId: user.id, role: user.role, sv: user.sv });
  await mergeGuestCart(user.id);
  await recordAuthEvent("REGISTER", parsed.data.email, user.id);
  // письмо не должно ломать регистрацию: если SMTP недоступен, ссылку можно запросить из кабинета
  await sendVerificationEmail({ id: user.id, name: parsed.data.name, email: parsed.data.email }).catch((e) =>
    console.error("[verify-email]", e),
  );
  redirect(safeNext(formData.get("next"), "/account"));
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
