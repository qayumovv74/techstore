import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

export const metadata: Metadata = { title: "Отписка от новостей", robots: { index: false } };

export default function UnsubscribedPage({ searchParams }: PageProps<"/unsubscribed">) {
  return (
    <main className="mx-auto w-full max-w-xl flex-1 px-4 py-16">
      <div className="rounded-[2rem] border border-white/10 bg-ink/75 p-8 backdrop-blur-xl">
        <Suspense fallback={<h1 className="text-2xl font-bold">Отписка от новостей</h1>}>
          <Result searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}

async function Result({ searchParams }: { searchParams: PageProps<"/unsubscribed">["searchParams"] }) {
  const { error } = await searchParams;
  if (error) {
    return (
      <>
        <h1 className="text-2xl font-bold">Ссылка не сработала</h1>
        <p className="mt-3 text-sm leading-relaxed text-text/90">
          Ссылка повреждена или устарела. Отписаться можно в профиле — переключатель «Новости и скидки» — или письмом в поддержку.
        </p>
        <div className="mt-6 flex flex-wrap gap-4 text-sm">
          <Link href="/account/profile" className="font-semibold text-lilac underline-offset-2 hover:underline">Профиль</Link>
          <Link href="/support" className="text-lilac underline-offset-2 hover:underline">Поддержка</Link>
        </div>
      </>
    );
  }
  return (
    <>
      <h1 className="text-2xl font-bold">Вы отписались</h1>
      <p className="mt-3 text-sm leading-relaxed text-text/90">
        Новости и скидки больше не придут. Письма о заказах — оплата, доставка, возврат — продолжат приходить: это не реклама.
        Подписаться снова можно в профиле.
      </p>
      <Link href="/" className="mt-6 inline-block text-sm font-semibold text-lilac underline-offset-2 hover:underline">На главную</Link>
    </>
  );
}
