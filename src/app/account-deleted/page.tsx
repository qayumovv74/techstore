import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Аккаунт удалён", robots: { index: false } };

export default function AccountDeletedPage() {
  return (
    <main className="mx-auto w-full max-w-xl flex-1 px-4 py-16">
      <div className="rounded-[2rem] border border-white/10 bg-ink/75 p-8 backdrop-blur-xl">
        <h1 className="text-2xl font-bold">Аккаунт удалён</h1>
        <p className="mt-3 text-sm leading-relaxed text-text/90">
          Мы удалили ваши личные данные и вышли из аккаунта на всех устройствах. Заказы храним обезличенно 3 года — они нужны для
          возвратов и гарантии. Из резервных копий данные пропадут через 14 дней.
        </p>
        <div className="mt-6 flex flex-wrap gap-4 text-sm">
          <Link href="/" className="font-semibold text-lilac underline-offset-2 hover:underline">На главную</Link>
          <Link href="/legal/privacy#delete" className="text-lilac underline-offset-2 hover:underline">Что удаляется и что хранится</Link>
        </div>
      </div>
    </main>
  );
}
