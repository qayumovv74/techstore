import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { legalDoc } from "@/content/legal";
import { getSeller } from "@/lib/seller";
import { CONSENT_COOKIE } from "@/lib/cookie-consent";
import { LegalArticle } from "../legal-article";
import { CookieSettings } from "../cookie-settings";

export async function generateMetadata({ params }: PageProps<"/legal/[slug]">): Promise<Metadata> {
  // заголовок от реквизитов не зависит, поэтому здесь хватает заглушек
  const doc = legalDoc((await params).slug, getSeller());
  return { title: doc?.title ?? "Документ не найден" };
}

export default function LegalPage({ params }: PageProps<"/legal/[slug]">) {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:py-10">
      <Suspense fallback={<div className="h-[70vh] animate-pulse rounded-[2rem] bg-surface-2/50" />}>
        <Doc params={params} />
      </Suspense>
    </main>
  );
}

async function Doc({ params }: { params: PageProps<"/legal/[slug]">["params"] }) {
  const { slug } = await params;
  // реквизиты из .env читаем при запросе, а не при сборке образа
  await connection();
  const doc = legalDoc(slug, getSeller());
  if (!doc) notFound();
  const choice = slug === "cookies" ? (await cookies()).get(CONSENT_COOKIE)?.value ?? null : null;
  return <LegalArticle doc={doc}>{slug === "cookies" ? <CookieSettings choice={choice} /> : null}</LegalArticle>;
}
