import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { getSeller } from "@/lib/seller";

export const metadata: Metadata = { title: "Контакты" };

const rows = [
  ["Интернет-магазин", "Круглосуточно"],
  ["Поддержка", "Пн–Вс 9:00–21:00"],
  ["Пункты выдачи", "Пн–Вс 10:00–22:00"],
];

export default function ContactsPage() {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
      <h1 className="text-3xl font-bold">Контакты</h1>
      <dl className="mt-6 divide-y divide-border rounded-2xl border border-border bg-surface">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4 px-5 py-4 text-sm">
            <dt className="text-muted">{k}</dt>
            <dd className="font-medium">{v}</dd>
          </div>
        ))}
      </dl>
      <Suspense fallback={<div className="mt-6 h-32 animate-pulse rounded-2xl bg-surface-2/50" />}>
        <SellerContacts />
      </Suspense>
      <Link href="/support" className="mt-6 flex items-center justify-between gap-4 rounded-2xl border border-white/10 bg-ink/60 px-5 py-4 text-sm backdrop-blur-md transition-colors hover:border-violet/50">
        <span><span className="font-semibold">Написать в поддержку</span><br /><span className="text-muted">Ответим на почту в течение рабочего дня</span></span>
        <span className="text-lilac" aria-hidden>→</span>
      </Link>
    </main>
  );
}

/** Почта, телефон и адрес продавца — из .env (SELLER_*). Внутренний ящик поддержки здесь не показываем */
async function SellerContacts() {
  await connection();
  const s = getSeller();
  const items: [string, React.ReactNode][] = [
    ["Почта", s.ready ? <a href={`mailto:${s.email}`} className="text-lilac hover:underline">{s.email}</a> : s.email],
    ...(s.phone ? [["Телефон", <a key="phone" href={`tel:${s.phone.replace(/[^\d+]/g, "")}`} className="text-lilac hover:underline">{s.phone}</a>] as [string, React.ReactNode]] : []),
    ["Адрес для писем и претензий", s.address],
  ];
  return (
    <section aria-labelledby="seller-contacts" className="mt-6 rounded-2xl border border-border bg-surface p-5 text-sm">
      <h2 id="seller-contacts" className="font-semibold">Связаться с продавцом</h2>
      <dl className="mt-3 flex flex-col gap-2">
        {items.map(([k, v]) => (
          <div key={k} className="grid gap-1 sm:grid-cols-[220px_1fr]">
            <dt className="text-muted">{k}</dt>
            <dd className="break-words font-medium">{v}</dd>
          </div>
        ))}
      </dl>
      <Link href="/requisites" className="mt-4 inline-block text-lilac underline-offset-2 hover:underline">Все реквизиты</Link>
    </section>
  );
}
