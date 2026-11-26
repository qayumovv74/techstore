"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui";
import type { ActionState } from "@/lib/validation";
import { saveFaq } from "./actions";

export type FaqValues = { id?: string; phrases: string; answer: string; linkLabel: string | null; linkHref: string | null; active: boolean };

const field = "w-full rounded-xl border border-border bg-text/5 px-3 py-2 text-sm outline-none focus:border-violet/70";

/** Форма ответа помощника: фразы-примеры, текст ответа и необязательная ссылка на страницу магазина */
export function FaqForm({ values, resolve, idPrefix }: { values?: FaqValues; resolve?: string; idPrefix: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(saveFaq, {});
  const fe = state.fieldErrors ?? {};
  const v = state.values;
  const err = (name: string) =>
    fe[name] ? (
      <span id={`${idPrefix}-${name}-error`} className="text-xs text-danger">
        {fe[name]![0]}
      </span>
    ) : null;

  return (
    // key: после сохранения нового ответа форма очищается
    <form action={action} key={values?.id ? values.id : (state.nonce ?? "new")} className="grid gap-3 md:grid-cols-2">
      {values?.id ? <input type="hidden" name="id" value={values.id} /> : null}
      {resolve ? <input type="hidden" name="resolve" value={resolve} /> : null}
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-muted">Как спрашивают — по фразе в строке</span>
        <textarea
          name="phrases"
          rows={4}
          defaultValue={v?.phrases ?? values?.phrases ?? resolve ?? ""}
          aria-invalid={fe.phrases ? true : undefined}
          aria-describedby={fe.phrases ? `${idPrefix}-phrases-error` : undefined}
          placeholder={"можно ли забрать заказ самому\nгде пункт самовывоза"}
          className={field}
        />
        {err("phrases")}
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-muted">Ответ помощника</span>
        <textarea
          name="answer"
          rows={4}
          defaultValue={v?.answer ?? values?.answer ?? ""}
          aria-invalid={fe.answer ? true : undefined}
          aria-describedby={fe.answer ? `${idPrefix}-answer-error` : undefined}
          className={field}
        />
        {err("answer")}
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-muted">Ссылка на страницу магазина (необязательно)</span>
        <input name="linkHref" defaultValue={v?.linkHref ?? values?.linkHref ?? ""} placeholder="/delivery" className={`${field} h-10`} />
        {err("linkHref")}
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-muted">Подпись ссылки</span>
        <input name="linkLabel" defaultValue={v?.linkLabel ?? values?.linkLabel ?? ""} placeholder="Условия доставки" className={`${field} h-10`} />
        {err("linkLabel")}
      </label>
      <div className="flex flex-wrap items-center gap-3 md:col-span-2">
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" name="active" defaultChecked={v ? v.active === "on" : (values?.active ?? true)} className="size-4 accent-[#916bbf]" />
          Помощник использует этот ответ
        </label>
        <Button loading={pending} size="sm" className="ml-auto">
          {values?.id ? "Сохранить" : "Научить помощника"}
        </Button>
        {state.ok ? (
          <span role="status" className="text-sm text-lilac">
            ✓ {state.message}
          </span>
        ) : null}
      </div>
    </form>
  );
}
