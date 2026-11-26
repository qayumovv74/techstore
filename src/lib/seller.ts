// Данные продавца для футера, «Реквизитов» и юридических документов.
// Всё берётся из .env, в репозитории только названия переменных.
// Читается при каждом запросе: страницы, которые это показывают, вызывают connection(),
// иначе при сборке Docker-образа в HTML попали бы заглушки вместо реквизитов.
// Без "server-only": список cookie из src/content/legal.ts импортируют e2e-тесты.
// SUPPORT_INBOX сюда намеренно не попадает: это внутренний ящик, на сайте его не показываем.

export type SellerKind = "npd" | "ip" | "ooo";

export type Seller = {
  kind: SellerKind;
  /** ФИО (самозанятый, ИП) или полное название (ООО) */
  name: string;
  inn: string;
  /** ОГРНИП или ОГРН. У самозанятого его нет. */
  ogrn: string | null;
  /** Адрес для писем и претензий */
  address: string;
  /** Публичная почта для покупателей */
  email: string;
  phone: string | null;
  /** Адрес сайта без слэша на конце */
  site: string;
  /** false, пока в .env не заполнены обязательные поля */
  ready: boolean;
};

const KINDS: SellerKind[] = ["npd", "ip", "ooo"];

function env(name: string): string {
  return (process.env[name] ?? "").trim();
}

export function getSeller(): Seller {
  const raw = env("SELLER_KIND");
  const kind: SellerKind = KINDS.includes(raw as SellerKind) ? (raw as SellerKind) : "npd";

  const name = env("SELLER_NAME");
  const inn = env("SELLER_INN");
  const ogrn = env("SELLER_OGRN") || null;
  const address = env("SELLER_ADDRESS");
  const email = env("SELLER_EMAIL");

  const ready =
    Boolean(name && inn && address && email) && (kind === "npd" || Boolean(ogrn));

  return {
    kind,
    name: name || "[ФИО продавца]",
    inn: inn || "[ИНН]",
    ogrn,
    address: address || "[адрес для писем и претензий]",
    email: email || "[почта для покупателей]",
    phone: env("SELLER_PHONE") || null,
    // Чужой домен по умолчанию подставлять нельзя: адрес берём из SITE_URL или APP_URL (он уже есть в .env)
    site: (env("SITE_URL") || env("APP_URL") || "http://localhost:3000").replace(/\/+$/, ""),
    ready,
  };
}

/** Как продавец называется в тексте: «Иванов Иван Иванович, плательщик налога на профессиональный доход» */
export function sellerTitle(s: Seller): string {
  switch (s.kind) {
    case "npd":
      return `${s.name}, плательщик налога на профессиональный доход`;
    case "ip":
      return `Индивидуальный предприниматель ${s.name}`;
    case "ooo":
      return s.name;
  }
}

/** Строки для блока «Реквизиты» */
export function sellerRequisites(s: Seller): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  if (s.kind === "npd") {
    rows.push(["Продавец", s.name]);
    rows.push(["Статус", "Самозанятый (налог на профессиональный доход)"]);
  } else if (s.kind === "ip") {
    rows.push(["Продавец", `ИП ${s.name}`]);
  } else {
    rows.push(["Продавец", s.name]);
  }
  rows.push(["ИНН", s.inn]);
  if (s.ogrn) rows.push([s.kind === "ip" ? "ОГРНИП" : "ОГРН", s.ogrn]);
  rows.push(["Адрес для писем и претензий", s.address]);
  rows.push(["Почта", s.email]);
  if (s.phone) rows.push(["Телефон", s.phone]);
  return rows;
}
