/* Типы помощника — общие для сервера и окна чата */

export type AssistantProduct = {
  slug: string;
  name: string;
  brand: string;
  price: string;
  image: string | null;
  inStock: boolean;
  /** Почему этот товар: 2–3 характеристики, важные для вопроса */
  note?: string;
};

/** Таблица «товар A против товара B» */
export type AssistantCompare = { head: [string, string]; rows: [string, string, string][] };

export const NEEDS = [
  "anc",
  "gps",
  "water",
  "stylus",
  "gaming",
  "oled",
  "fast",
  "headphones",
  "tws",
  "overear",
  "speaker",
  "watch",
  "band",
  "tag",
  "powerbank",
] as const;
export type Need = (typeof NEEDS)[number];

export const SORTS = ["popular", "cheap", "top", "fit", "camera", "battery", "screen", "compact", "storage"] as const;
export type SortKey = (typeof SORTS)[number];

/**
 * Что человек ищет сейчас. Возвращается с ответом и отправляется со следующим вопросом —
 * так помощник понимает «а подешевле?» и «а Samsung?». Хранится только во вкладке.
 */
export type AssistantContext = {
  category?: string;
  brands?: string[];
  exclude?: string[];
  min?: number;
  max?: number;
  needs?: Need[];
  minStorage?: number;
  minRam?: number;
  sort?: SortKey;
  offset?: number;
  /** Что показали в прошлый раз: для «подешевле», «другой бренд» и «сравни их» */
  shown?: string[];
  /** Товар, о котором шла речь: для «а сколько у него памяти?» */
  product?: string;
};

export type AssistantReply = {
  text: string;
  products?: AssistantProduct[];
  links?: { label: string; href: string }[];
  chips?: string[];
  compare?: AssistantCompare;
  /** Что помощник понял — для оценки ответов в админке */
  intent: string;
  /** false — помощник не нашёл ответа, вопрос попадает в «Вопросы без ответа» */
  answered: boolean;
  /** Подсказки после «Не то»: как уточнить именно этот ответ */
  refine?: string[];
  ctx?: AssistantContext;
};

export const START_CHIPS = ["Подобрать смартфон", "Ноутбук для учёбы", "Наушники с шумоподавлением", "Где мой заказ?", "Доставка и оплата"];
