import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { and, count, desc, gte, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireRole, STAFF_ROLES } from "@/lib/auth";
import { msk } from "@/lib/datetime";
import { buttonVariants } from "@/components/ui/button-variants";
import { deleteFaq, resolveFeedback } from "./actions";
import { FaqForm } from "./faq-form";
import { TryForm } from "./try-form";

export const metadata: Metadata = { title: "Помощник" };

const KIND = {
  DOWN: { label: "«Не то»", tone: "bg-danger/15 text-danger" },
  UNANSWERED: { label: "Без ответа", tone: "bg-violet/20 text-lilac" },
  UP: { label: "«Полезно»", tone: "bg-surface-2 text-muted" },
} as const;

export default function AssistantAdminPage({ searchParams }: PageProps<"/admin/assistant">) {
  return (
    <Suspense fallback={<div className="h-64 animate-pulse rounded-3xl bg-surface-2/60" />}>
      <Assistant searchParams={searchParams} />
    </Suspense>
  );
}

const card = "rounded-3xl border border-white/10 bg-glass p-5 backdrop-blur-md";

async function Assistant({ searchParams }: { searchParams: PageProps<"/admin/assistant">["searchParams"] }) {
  await requireRole(STAFF_ROLES, "/admin/assistant");
  const { teach } = await searchParams;
  const teachQuestion = typeof teach === "string" ? teach.slice(0, 500) : undefined;
  const fb = schema.assistantFeedback;

  const [stats, todo, faqs] = await Promise.all([
    db.select({ kind: fb.kind, n: count() }).from(fb).where(gte(fb.createdAt, sql`now() - interval '30 days'`)).groupBy(fb.kind),
    db
      .select({
        question: fb.question,
        n: count(),
        last: sql<Date>`max(${fb.createdAt})`.mapWith((v: string | Date) => new Date(v)),
        kinds: sql<string[]>`array_agg(distinct ${fb.kind}::text)`,
        answer: sql<string | null>`(array_agg(${fb.answer} order by ${fb.createdAt} desc))[1]`,
      })
      .from(fb)
      .where(and(isNull(fb.resolvedAt), inArray(fb.kind, ["DOWN", "UNANSWERED"])))
      .groupBy(fb.question)
      .orderBy(desc(count()), desc(sql`max(${fb.createdAt})`))
      .limit(50),
    db.select().from(schema.assistantFaq).orderBy(desc(schema.assistantFaq.updatedAt)),
  ]);
  const n = (k: keyof typeof KIND) => stats.find((s) => s.kind === k)?.n ?? 0;
  const rated = n("UP") + n("DOWN");

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h2 className="text-xl font-bold">Помощник</h2>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Здесь видно, где помощник ошибся или не нашёл ответа, и можно научить его новому. Вопросы сохраняются без имени, почты и IP;
          телефоны и почты в тексте заменены звёздочками. Хранятся 6 месяцев.
        </p>
      </div>

      <dl className="grid gap-3 sm:grid-cols-4">
        {[
          ["«Полезно» за 30 дней", n("UP")],
          ["«Не то» за 30 дней", n("DOWN")],
          ["Без ответа за 30 дней", n("UNANSWERED")],
          ["Доля полезных", rated ? `${Math.round((n("UP") / rated) * 100)}%` : "—"],
        ].map(([label, value]) => (
          <div key={label} className={card}>
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="mt-1 text-2xl font-bold">{value}</dd>
          </div>
        ))}
      </dl>

      <section aria-labelledby="todo-title" className="flex flex-col gap-3">
        <h3 id="todo-title" className="text-lg font-semibold">
          Чему научить · {todo.length}
        </h3>
        {todo.length ? (
          <ul className="flex flex-col gap-3">
            {todo.map((row) => (
              <li key={row.question} className={card}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <p className="font-semibold">«{row.question}»</p>
                  <div className="flex flex-wrap gap-1.5">
                    {row.kinds.map((k) => (
                      <span key={k} className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${KIND[k as keyof typeof KIND]?.tone ?? ""}`}>
                        {KIND[k as keyof typeof KIND]?.label ?? k}
                      </span>
                    ))}
                    {row.n > 1 ? <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs">×{row.n}</span> : null}
                  </div>
                </div>
                <p className="mt-1 text-xs text-muted">Последний раз: {msk(row.last)}</p>
                {row.answer ? (
                  <details className="mt-2 text-sm">
                    <summary className="cursor-pointer text-muted">Что ответил помощник</summary>
                    <p className="mt-2 whitespace-pre-line rounded-2xl bg-ink/50 p-3">{row.answer}</p>
                  </details>
                ) : null}
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link href={`/admin/assistant?teach=${encodeURIComponent(row.question)}#new`} className={buttonVariants({ size: "sm" })}>
                    Научить
                  </Link>
                  <form action={resolveFeedback}>
                    <input type="hidden" name="question" value={row.question} />
                    <button className={buttonVariants({ size: "sm", variant: "outline" })}>Разобрано</button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className={`${card} text-sm text-muted`}>Новых вопросов нет — помощник справляется.</p>
        )}
      </section>

      <section id="new" aria-labelledby="new-title" className={`${card} scroll-mt-28`}>
        <h3 id="new-title" className="text-lg font-semibold">
          {teachQuestion ? "Научить ответу на вопрос" : "Новый ответ"}
        </h3>
        <p className="mt-1 mb-4 text-sm text-muted">
          Добавьте несколько формулировок — помощник узнает и похожие, с опечатками. Выученные ответы проверяются раньше встроенных.
        </p>
        <FaqForm resolve={teachQuestion} idPrefix="new" />
      </section>

      <section aria-labelledby="try-title" className={card}>
        <h3 id="try-title" className="mb-3 text-lg font-semibold">
          Проверить помощника
        </h3>
        <TryForm />
      </section>

      <section aria-labelledby="faq-title" className="flex flex-col gap-3">
        <h3 id="faq-title" className="text-lg font-semibold">
          Выученные ответы · {faqs.length}
        </h3>
        {faqs.length ? (
          <ul className="flex flex-col gap-3">
            {faqs.map((f) => (
              <li key={f.id} className={card}>
                <FaqForm values={f} idPrefix={f.id} />
                <form action={deleteFaq} className="mt-3 border-t border-white/10 pt-3">
                  <input type="hidden" name="id" value={f.id} />
                  <button className="text-sm text-danger hover:underline">Удалить ответ</button>
                </form>
              </li>
            ))}
          </ul>
        ) : (
          <p className={`${card} text-sm text-muted`}>Пока ни одного — помощник отвечает встроенными правилами.</p>
        )}
      </section>
    </div>
  );
}
