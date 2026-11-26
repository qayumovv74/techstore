import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { getSeller, sellerRequisites } from "@/lib/seller";
import { LEGAL_LINKS } from "@/content/legal";

export const metadata: Metadata = { title: "Реквизиты" };

export default function RequisitesPage() {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:py-10">
      <div className="rounded-[2rem] border border-white/10 bg-ink/75 p-6 backdrop-blur-xl sm:p-10">
        <h1 className="text-2xl font-bold sm:text-3xl">Реквизиты</h1>
        <Suspense fallback={<div className="mt-6 h-56 animate-pulse rounded-2xl bg-surface-2/50" />}>
          <Requisites />
        </Suspense>
        <h2 className="mt-8 text-lg font-bold">Документы</h2>
        <ul className="mt-3 grid gap-1.5 text-sm sm:grid-cols-2">
          {LEGAL_LINKS.filter((l) => l.href !== "/requisites").map((l) => (
            <li key={l.href}>
              <Link href={l.href} className="text-lilac underline-offset-2 hover:underline">
                {l.label}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}

async function Requisites() {
  // реквизиты из .env читаем при запросе: в Docker-образе на этапе сборки их ещё нет
  await connection();
  const seller = getSeller();
  return (
    <>
      {!seller.ready ? (
        <p className="mt-4 rounded-2xl border border-violet/40 bg-violet/10 px-4 py-3 text-sm">
          Реквизиты продавца ещё не заполнены: магазин работает в демо-режиме и ничего не продаёт.
        </p>
      ) : null}
      <dl className="mt-6 divide-y divide-lilac/20 rounded-2xl border border-lilac/25 text-sm">
        {sellerRequisites(seller).map(([k, v]) => (
          <div key={k} className="grid gap-1 px-4 py-3 sm:grid-cols-[220px_1fr] sm:gap-4">
            <dt className="text-muted">{k}</dt>
            <dd className="break-words font-medium">{v}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
