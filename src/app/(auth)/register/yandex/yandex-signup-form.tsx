"use client";

import { useActionState, useState } from "react";
import { ArrowRight } from "lucide-react";
import { Button, Field } from "@/components/ui";
import type { FormState } from "@/lib/validation";
import { completeYandexSignup } from "../../actions";
import { SignupConsents, type AgeChoice } from "../../signup-consents";

/** Последний шаг первого входа через Яндекс ID: возраст и согласия, потом создаётся аккаунт */
export function YandexSignupForm({ name, email }: { name: string; email: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(completeYandexSignup, {});
  const [age, setAge] = useState<AgeChoice>((state.values?.ageGroup as AgeChoice) ?? "");
  const fe = state.fieldErrors ?? {};

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-semibold leading-tight md:text-4xl">
        <span className="font-light tracking-tighter">Почти готово</span>
      </h1>
      <p className="text-muted">
        Яндекс передал нам ваше имя и почту <span className="font-semibold text-text">{email}</span>. Аккаунт появится, когда вы
        выберете возраст и дадите согласие на обработку данных. Пока вы этого не сделали, мы ничего не сохраняем.
      </p>

      <form action={action} className="space-y-5" noValidate>
        <Field label="Имя" name="name" autoComplete="name" defaultValue={state.values?.name ?? name} errors={fe.name} required />
        <SignupConsents age={age} onAgeChange={setAge} values={state.values} errors={fe} />

        {state.error ? (
          <p role="alert" className="rounded-2xl bg-danger/10 px-4 py-3 text-sm text-danger">
            {state.error}
          </p>
        ) : null}

        <Button
          type="submit"
          loading={pending}
          disabled={age === "CHILD"}
          rightIcon={<ArrowRight aria-hidden />}
          rightIconMotion="arrow"
          className="h-12 w-full rounded-2xl text-[15px]"
        >
          {pending ? "Подождите…" : "Создать аккаунт"}
        </Button>
      </form>
    </div>
  );
}
