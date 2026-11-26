"use client";

import { cn } from "@/lib/cn";
import { ConsentCheck as Check, DocLink } from "@/components/consent-check";

/*
  Возраст и галочки при регистрации — общие для формы по почте и для первого входа через Яндекс ID.
  Ни одна галочка не стоит заранее: согласие засчитывается, только если человек отметил его сам.
  Согласие на обработку данных и на новости — разные галочки, рассылка необязательна.
*/

export const AGE_GROUPS = {
  ADULT: "18 лет и старше",
  TEEN: "14–17 лет",
  CHILD: "Младше 14 лет",
} as const;
export type AgeChoice = keyof typeof AGE_GROUPS | "";

type Errors = Partial<Record<string, string[]>>;

export function SignupConsents({
  age,
  onAgeChange,
  values,
  errors,
}: {
  age: AgeChoice;
  onAgeChange: (age: AgeChoice) => void;
  values?: Record<string, string>;
  errors: Errors;
}) {
  return (
    <div className="flex flex-col gap-4">
      <fieldset aria-describedby={errors.ageGroup ? "ageGroup-error" : undefined}>
        <legend className="text-sm font-medium text-muted">Возраст</legend>
        <div className="mt-1.5 grid gap-2 sm:grid-cols-3">
          {(Object.keys(AGE_GROUPS) as (keyof typeof AGE_GROUPS)[]).map((value) => (
            <label
              key={value}
              className={cn(
                "flex cursor-pointer items-center gap-2 rounded-2xl border bg-text/5 px-3 py-2.5 text-sm transition-colors",
                "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-lilac",
                age === value ? "border-violet bg-violet/15" : "border-lilac/50 hover:border-violet",
              )}
            >
              {/* не controlled: после ответа с ошибкой React сбрасывает форму, и выбор берётся из defaultChecked */}
              <input
                type="radio"
                name="ageGroup"
                value={value}
                defaultChecked={values?.ageGroup === value}
                onChange={() => onAgeChange(value)}
                className="size-4 accent-[#916bbf]"
              />
              {AGE_GROUPS[value]}
            </label>
          ))}
        </div>
        {errors.ageGroup ? (
          <span id="ageGroup-error" className="mt-1 block text-sm text-danger">
            {errors.ageGroup[0]}
          </span>
        ) : null}
      </fieldset>

      {age === "CHILD" ? (
        <p role="alert" className="rounded-2xl bg-danger/10 px-4 py-3 text-sm text-danger">
          Зарегистрироваться можно с 14 лет. Смотреть каталог и собирать корзину можно и без аккаунта.
        </p>
      ) : null}

      {age === "TEEN" ? (
        <Check name="parental" defaultChecked={values?.parental === "on"} errors={errors.parental}>
          Мой родитель или другой законный представитель знает о регистрации и согласен на обработку моих данных
        </Check>
      ) : null}

      <Check name="consent" defaultChecked={values?.consent === "on"} errors={errors.consent}>
        Я даю <DocLink href="/legal/consent">согласие на обработку персональных данных</DocLink> на условиях{" "}
        <DocLink href="/legal/privacy">Политики</DocLink>
      </Check>

      <Check name="marketing" defaultChecked={values?.marketing === "on"} errors={errors.marketing}>
        Присылать новости и скидки на почту — необязательно,{" "}
        <DocLink href="/legal/marketing">условия рассылки</DocLink>
      </Check>
    </div>
  );
}
