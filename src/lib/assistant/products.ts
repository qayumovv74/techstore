/*
  Снимок каталога для помощника: все активные товары с характеристиками, остатком и числом продаж.
  Товаров десятки, поэтому держим их в памяти минуту и фильтруем в коде —
  так помощник понимает «256 ГБ», «с шумоподавлением», «для игр», чего нет в фильтрах каталога.
*/
import "server-only";
import { asc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { normalize, words } from "./text";

const { products, stock, categories, productImages, orderItems, orders } = schema;

export type Features = {
  storage?: number; // ГБ
  ram?: number; // ГБ
  screen?: number; // дюймы
  hz?: number;
  camera?: number; // Мп
  batteryH?: number; // часы работы
  anc?: boolean;
  gps?: boolean;
  water?: boolean;
  gpu?: string;
  /** true — стилус в комплекте, "separate" — поддерживается, покупается отдельно */
  stylus?: boolean | "separate";
  oled?: boolean;
  kind?: "tws" | "overear" | "speaker" | "watch" | "band" | "tag" | "powerbank";
};

export type Item = {
  id: string;
  slug: string;
  name: string;
  brand: string;
  /** копейки */
  price: number;
  specs: Record<string, string>;
  available: number;
  category: string;
  image: string | null;
  sold: number;
  /** слова названия для поиска по модели: «galaxy», «s25», «ultra» */
  base: string[];
  /** те же слова и их части: s25 → s, 25 */
  tokens: string[];
  f: Features;
};

const num = (s: string | undefined) => {
  const m = s?.replace(",", ".").match(/\d+(\.\d+)?/);
  return m ? Number(m[0]) : undefined;
};
const yes = (s: string | undefined) => (s ? !/^нет$/i.test(s.trim()) : undefined);

/** Из «Память: 256 ГБ», «Автономность: 21 день» — числа, по которым можно сравнивать */
export function features(category: string, name: string, specs: Record<string, string>): Features {
  const f: Features = {};
  const memory = specs["Память"] ?? specs["SSD"];
  if (memory) f.storage = /тб|tb/i.test(memory) ? (num(memory) ?? 0) * 1024 : num(memory);
  const nameStorage = name.match(/(\d+)\s*(gb|гб|tb|тб)/i) ?? name.match(/\d+\/(\d+)/);
  if (!f.storage && nameStorage) f.storage = Number(nameStorage[1]) * (/t/i.test(nameStorage[2] ?? "") ? 1024 : 1);
  f.ram = num(specs["ОЗУ"]) ?? num(name.match(/(\d+)\/\d+/)?.[1]);
  const screen = specs["Экран"];
  if (screen) {
    f.screen = num(screen);
    f.hz = num(screen.match(/(\d+)\s*гц/i)?.[1]);
    f.oled = /oled/i.test(screen);
  }
  f.camera = num(specs["Камера"]);
  const battery = specs["Автономность"];
  if (battery) f.batteryH = (num(battery) ?? 0) * (/д(ень|ня|ней)/i.test(battery) ? 24 : 1);
  f.anc = yes(specs["Шумоподавление"]);
  f.gps = yes(specs["GPS"]);
  f.water = /ip6[78]/i.test(specs["Защита"] ?? "");
  f.gpu = specs["Видео"];
  f.stylus = yes(specs["Стилус"]);
  if (f.stylus === undefined && category === "tablets" && /ipad/i.test(name)) f.stylus = "separate"; // Apple Pencil

  const type = specs["Тип"];
  if (category === "audio") f.kind = type === "Колонка" ? "speaker" : type === "Накладные" ? "overear" : "tws";
  if (category === "wearables") {
    f.kind = specs["Ёмкость"] ? "powerbank" : /airtag/i.test(name) ? "tag" : /band|браслет/i.test(name) ? "band" : "watch";
  }
  return f;
}

/** Части слова из букв и цифр: s25 → s + 25, watch8 → watch + 8, 17pro → 17 + pro */
export function splitAlnum(w: string) {
  if (/^\d+(gb|tb|mm|гб|тб|мм)$/.test(w)) return []; // 256gb — объём, а не модель
  const m = w.match(/^([a-zа-я]+)(\d+[a-z]?)$/) ?? w.match(/^(\d+)([a-zа-я]{2,})$/);
  return m ? [m[1], m[2]] : [];
}

/** Слова названия товара: «Galaxy S25 Ultra 512GB» → galaxy, s25, ultra, 512gb */
export function nameTokens(brand: string, name: string) {
  const base = [...new Set(words(normalize(`${brand} ${name}`).replace(/[()]/g, " ").replace(/\//g, " ")))];
  return { base, all: [...new Set([...base, ...base.flatMap(splitAlnum)])] };
}

type Cache = { at: number; items: Item[] };
const store = globalThis as { __assistantCatalog?: Cache };

export async function loadItems(): Promise<Item[]> {
  const cached = store.__assistantCatalog;
  if (cached && Date.now() - cached.at < 60_000) return cached.items;

  const sold = db
    .select({ productId: orderItems.productId, n: sql<number>`sum(${orderItems.qty})::int`.as("n") })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(sql`${orders.status} not in ('CANCELLED', 'PENDING_PAYMENT')`)
    .groupBy(orderItems.productId)
    .as("sold");

  const rows = await db
    .select({
      id: products.id,
      slug: products.slug,
      name: products.name,
      brand: products.brand,
      price: products.price,
      specs: products.specs,
      available: sql<number>`coalesce(${stock.quantity} - ${stock.reserved}, 0)::int`,
      category: categories.slug,
      sold: sql<number>`coalesce(${sold.n}, 0)::int`,
      image: sql<string | null>`(select ${productImages.url} from ${productImages}
        where ${productImages.productId} = ${products.id} order by ${productImages.position} limit 1)`,
    })
    .from(products)
    .innerJoin(categories, eq(categories.id, products.categoryId))
    .leftJoin(stock, eq(stock.productId, products.id))
    .leftJoin(sold, eq(sold.productId, products.id))
    .where(eq(products.isActive, true))
    .orderBy(asc(products.price));

  const items: Item[] = rows.map((r) => ({
    ...r,
    available: Math.max(0, Number(r.available)),
    sold: Number(r.sold),
    ...(({ base, all }) => ({ base, tokens: all }))(nameTokens(r.brand, r.name)),
    f: features(r.category, r.name, r.specs),
  }));
  store.__assistantCatalog = { at: Date.now(), items };
  return items;
}
