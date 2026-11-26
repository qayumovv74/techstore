import Link from "next/link";
import { connection } from "next/server";
import { LEGAL_LINKS } from "@/content/legal";
import { getSeller, sellerTitle } from "@/lib/seller";
import { isDemoStore } from "@/lib/demo";
import HalftoneWordmarkFooter, { type FooterColumn } from "./ui/halftone-wordmark-footer";

const columns: FooterColumn[] = [
  {
    title: "Покупателям",
    links: [
      { label: "Каталог", href: "/catalog" },
      { label: "Доставка", href: "/delivery" },
      { label: "Возврат и обмен", href: "/legal/returns" },
      { label: "Контакты", href: "/contacts" },
      { label: "Поддержка", href: "/support" },
    ],
  },
  {
    title: "Личный кабинет",
    links: [
      { label: "Мои заказы", href: "/account/orders" },
      { label: "Избранное", href: "/account/favorites" },
      { label: "Адреса доставки", href: "/account/addresses" },
      { label: "Профиль и данные", href: "/account/profile" },
    ],
  },
  {
    title: "Режим работы",
    links: [
      { label: "Магазин — круглосуточно", href: "/contacts" },
      { label: "Поддержка 9:00–21:00", href: "/contacts" },
      { label: "Выдача 10:00–22:00", href: "/contacts" },
    ],
  },
  {
    title: "Документы",
    links: [
      ...LEGAL_LINKS.filter((l) => l.href !== "/legal/returns").map((l) => ({ label: l.label, href: l.href })),
      { label: "Настройки cookie", href: "/legal/cookies#settings" },
    ],
  },
];

/** Футер с реквизитами продавца. Реквизиты — из .env, поэтому читаем их при запросе (connection) */
export async function SiteFooter() {
  await connection();
  const seller = getSeller();
  const note = (
    <>
      Продавец: {sellerTitle(seller)}, ИНН {seller.inn} · <Link href="/requisites">Реквизиты</Link>
      {isDemoStore() ? " · Демо-режим: заказы не доставляются" : ""}
    </>
  );
  return (
    <HalftoneWordmarkFooter
      wordmark="techstore"
      label="TechStore"
      meta="© 2026 · Москва"
      description="Техника, гаджеты и аксессуары с официальной гарантией. Доставка по Москве на следующий день."
      columns={columns}
      note={note}
      className="mt-20 border-t border-white/5 bg-linear-to-b from-ink/30 to-ink/90 pb-[19vw] md:pb-[17vw]"
    />
  );
}
