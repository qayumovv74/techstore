"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui";
import { tryAssistant, type TryState } from "./actions";

/** Проверка: что помощник ответит на вопрос прямо сейчас — с учётом выученных ответов */
export function TryForm() {
  const [state, action, pending] = useActionState<TryState, FormData>(tryAssistant, {});
  return (
    <div className="flex flex-col gap-3">
      <form action={action} className="flex flex-wrap gap-2">
        <label htmlFor="try-question" className="sr-only">
          Вопрос помощнику
        </label>
        <input
          id="try-question"
          name="question"
          defaultValue={state.question ?? ""}
          placeholder="Например: можно ли забрать заказ самому"
          className="h-10 min-w-0 flex-1 rounded-xl border border-border bg-text/5 px-3 text-sm outline-none focus:border-violet/70"
        />
        <Button loading={pending} variant="outline" className="h-10">
          Спросить
        </Button>
      </form>
      {state.text ? (
        <div className="rounded-2xl bg-ink/50 p-4 text-sm" data-testid="try-answer">
          <p className="text-xs text-muted">
            Понял как: <code>{state.intent}</code>
            {state.answered ? "" : " · ответа не нашёл"}
          </p>
          <p className="mt-2 whitespace-pre-line">{state.text}</p>
          {state.products?.length ? <p className="mt-2 text-xs text-muted">Товары: {state.products.join("; ")}</p> : null}
          {state.links?.length ? <p className="mt-1 text-xs text-muted">Ссылки: {state.links.join("; ")}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
