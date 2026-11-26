"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { ArrowRight, RotateCw } from "lucide-react";
import { Button, Field } from "@/components/ui";
import { confirmSignupCode, resendSignupCode, type CodeState } from "../../actions";

/** Ввод 6-значного кода. Аккаунт создаётся только здесь — после верного кода */
export function CodeForm({ email, minutes, resendIn, devCode }: { email: string; minutes: number; resendIn: number; devCode?: string }) {
  const [state, action, pending] = useActionState<CodeState, FormData>(confirmSignupCode, {});
  const [resent, resend, resending] = useActionState<CodeState>(resendSignupCode, {});
  const input = useRef<HTMLInputElement>(null);

  // после нового кода — курсор снова в поле
  useEffect(() => {
    if (resent.sent) input.current?.focus();
  }, [resent]);

  const gone = state.gone || resent.gone;
  const code = resent.devCode ?? devCode;
  // ошибка «неверный код» относится к прежнему коду, если после неё прислали новый
  const codeError = state.error && !(resent.sent && (resent.at ?? 0) > (state.at ?? 0)) ? state.error : undefined;
  // сколько ждать до «Отправить ещё раз»: после отправки — минута, после «рано» — сколько сказал сервер
  const wait = resent.sent ? 60 : (resent.waitSeconds ?? resendIn);

  return (
    <div className="flex flex-col gap-6">
      <h1 className="animate-element text-4xl font-semibold leading-tight">
        <span className="font-light tracking-tighter">Код из письма</span>
      </h1>
      <p className="animate-element animate-delay-100 text-muted">
        Отправили 6 цифр на <span className="font-semibold text-text">{email}</span>. Код действует {minutes} минут. Пока вы его не
        ввели, аккаунта нет.
      </p>

      {code ? (
        <div className="rounded-2xl border border-dashed border-violet/60 bg-violet/10 p-4 text-sm">
          <p className="text-xs text-muted">Режим разработки: SMTP не настроен, поэтому показываем код здесь.</p>
          <p className="mt-1 font-mono text-2xl font-bold tracking-[0.3em] text-lilac" data-testid="dev-code">
            {code}
          </p>
        </div>
      ) : null}

      {gone ? (
        <div className="flex flex-col gap-3">
          <p role="alert" className="rounded-2xl bg-danger/10 px-4 py-3 text-sm text-danger">
            {state.gone ? state.error : resent.error}
          </p>
          <Link href="/register" className="font-semibold text-lilac hover:underline">
            Заполнить форму заново →
          </Link>
        </div>
      ) : (
        <>
          <form action={action} className="flex flex-col gap-5" noValidate>
            <Field
              ref={input}
              label="Код из письма"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              maxLength={7}
              placeholder="000000"
              autoFocus
              className="font-mono text-xl tracking-[0.4em]"
              errors={codeError ? [codeError] : undefined}
            />
            <Button
              type="submit"
              loading={pending}
              rightIcon={<ArrowRight aria-hidden />}
              rightIconMotion="arrow"
              className="h-12 w-full rounded-2xl text-[15px]"
            >
              {pending ? "Проверяем…" : "Подтвердить и создать аккаунт"}
            </Button>
          </form>

          <form action={resend} className="flex flex-col gap-2 text-sm">
            {resent.sent ? (
              <p role="status" className="text-lilac">
                {resent.message}
              </p>
            ) : resent.error ? (
              <p role="alert" className="text-danger">
                {resent.error}
              </p>
            ) : null}
            {/* key: после каждого ответа сервера отсчёт начинается заново */}
            <ResendButton key={resent.at ?? 0} seconds={wait} loading={resending} />
            <p className="text-center text-muted">
              Письма нет? Проверьте папку «Спам». Ошиблись почтой?{" "}
              <Link href="/register" className="font-semibold text-lilac hover:underline">
                Указать другую
              </Link>
            </p>
          </form>
        </>
      )}
    </div>
  );
}

/** «Отправить код ещё раз» с обратным отсчётом: раньше чем через минуту новый код не отправляем */
function ResendButton({ seconds, loading }: { seconds: number; loading: boolean }) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);

  return (
    <Button type="submit" variant="outline" loading={loading} disabled={left > 0} leftIcon={<RotateCw aria-hidden />} className="h-11 w-full rounded-2xl">
      {left > 0 ? `Отправить код ещё раз через ${left} с` : "Отправить код ещё раз"}
    </Button>
  );
}
