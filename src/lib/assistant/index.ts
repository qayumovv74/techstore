/*
  Помощник магазина без внешнего ИИ. Понимает вопрос по словарю и правилам:
  подбирает технику по категории, бренду, бюджету, назначению и характеристикам,
  сравнивает две модели, отвечает про конкретный товар, доставку, оплату, возврат и заказы,
  помнит, о чём шла речь («а подешевле?», «а Samsung?»), исправляет опечатки и раскладку.
  Ответы, которым его научили в админке, проверяются раньше встроенных.

  Если когда-нибудь подключите LLM — достаточно заменить answer(), интерфейс останется тем же.
*/
import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { catalogHref } from "@/app/catalog/url";
import { deliveryInfo } from "@/data/cities";
import { getCurrentUser } from "@/lib/auth";
import { parseFilters, type Sort } from "@/lib/catalog";
import { getCity } from "@/lib/city";
import { formatPrice, pluralize, statusLabel } from "@/lib/format";
import { matchFaq } from "./faq";
import { ADVICE, SMALL_TALK, TOPICS } from "./knowledge";
import { loadItems, splitAlnum, type Item } from "./products";
import { correctWords, fromWrongLayout, normalize, words } from "./text";
import { START_CHIPS, type AssistantContext, type AssistantProduct, type AssistantReply, type Need, type SortKey } from "./types";

export { START_CHIPS };
export type { AssistantContext, AssistantReply } from "./types";

type Forms = [string, string, string];

/* ─── словарь ─── */

const CATEGORIES: { slug: string; forms: Forms; re: RegExp }[] = [
  {
    slug: "smartphones",
    forms: ["смартфон", "смартфона", "смартфонов"],
    re: /смартфон|телефон(?!\s+(магазин|поддержк))|айфон|iphone|galaxy\s*[as]\d|pixel|пиксел|мобильн|мобилк|сотов/,
  },
  { slug: "laptops", forms: ["ноутбук", "ноутбука", "ноутбуков"], re: /ноутбук|ноут(?![а-я])|макбук|macbook|лэптоп|ультрабук|laptop/ },
  { slug: "tablets", forms: ["планшет", "планшета", "планшетов"], re: /планшет|айпад|ipad|(^|\s)(pad|tab)(\s|$)/ },
  { slug: "audio", forms: ["аудиотовар", "аудиотовара", "аудиотоваров"], re: /наушник|колонк|airpods|эйрподс|buds|гарнитур|акустик|tws|вкладыш|затычк/ },
  {
    slug: "wearables",
    forms: ["гаджет", "гаджета", "гаджетов"],
    re: /смарт-?час|умн(ые|ых) час|(^|[^а-я])час(ы|ики|ов)([^а-я]|$)|браслет|фитнес|трекер|watch|airtag|метк|пауэрбанк|повербанк|power\s*bank|powerbank|внешн[а-я]* аккумулятор|зарядк/,
  },
];

/** Подвиды внутри категории: колонка, накладные наушники, часы, метка, внешний аккумулятор */
const KINDS: { need: Need; category: string; forms: Forms; re: RegExp }[] = [
  { need: "powerbank", category: "wearables", forms: ["внешний аккумулятор", "внешних аккумулятора", "внешних аккумуляторов"], re: /пауэрбанк|повербанк|power\s*bank|powerbank|внешн[а-я]* аккумулятор|зарядк/ },
  { need: "tag", category: "wearables", forms: ["метка", "метки", "меток"], re: /airtag|метк|трекер для (ключ|вещ|сумк)|найти (ключи|вещи)/ },
  { need: "band", category: "wearables", forms: ["браслет", "браслета", "браслетов"], re: /браслет|фитнес-?трекер|band/ },
  { need: "watch", category: "wearables", forms: ["модель часов", "модели часов", "моделей часов"], re: /час(ы|ики|ов)|watch|смарт-?час/ },
  { need: "speaker", category: "audio", forms: ["колонка", "колонки", "колонок"], re: /колонк|акустик/ },
  { need: "overear", category: "audio", forms: ["модель наушников", "модели наушников", "моделей наушников"], re: /накладн|полноразмер|большие наушники|мониторн/ },
  { need: "tws", category: "audio", forms: ["модель наушников", "модели наушников", "моделей наушников"], re: /вкладыш|tws|затычк|капельк|true wireless|беспроводные наушники/ },
  { need: "headphones", category: "audio", forms: ["модель наушников", "модели наушников", "моделей наушников"], re: /наушник|гарнитур|airpods|эйрподс|buds/ },
];

const NEED_RULES: { need: Need; re: RegExp; label: string }[] = [
  { need: "anc", re: /шумодав|шумоподав|шумоизол|(^|\s)anc(\s|$)|без шума|в метро|в самолет/, label: "с шумоподавлением" },
  { need: "gps", re: /gps|джипиэс|навигац|для бега|бегать|пробеж|маршрут/, label: "с GPS" },
  { need: "water", re: /влагозащ|водонепрониц|водостойк|ip6[78]|для душа|бассейн|в воду|у воды|дожд|пляж/, label: "с защитой от воды" },
  { need: "stylus", re: /стилус|рисова|рисунк|(^|\s)pen(\s|$)|перо|скетч|от руки/, label: "с поддержкой стилуса" },
  { need: "gaming", re: /(^|\s)игр|игров|гейм|game|rtx|видеокарт|киберспорт|катать/, label: "для игр" },
  { need: "oled", re: /oled|amoled|олед/, label: "с OLED-экраном" },
  { need: "fast", re: /120 ?гц|144 ?гц|плавн(ый|ым) экран|высок(ой|ая) частот/, label: "с экраном от 120 Гц" },
];
const NEED_LABEL = Object.fromEntries(NEED_RULES.map((r) => [r.need, r.label])) as Partial<Record<Need, string>>;

/** Назначение → категория по умолчанию, сортировка и совет */
const PURPOSES: { id: keyof typeof ADVICE; re: RegExp; category?: string; sort?: SortKey; needs?: Need[] }[] = [
  { id: "drawing", re: /рисова|рисунк|скетч|иллюстрац|от руки/, category: "tablets", needs: ["stylus"] },
  { id: "sport", re: /спорт|(^|\s)бег(\s|а|ать)|бегать|пробеж|трениров|велосипед|плаван|марафон/, category: "wearables", needs: ["watch", "gps"] },
  { id: "camera", re: /камер|фото|снима|селфи|фотограф|блог|съемк|тикток|сторис/, category: "smartphones", sort: "camera" },
  { id: "battery", re: /автоном|батаре|долго (работ|держ)|заряд (держ|хват)|без подзаряд|держит заряд|аккумулятор(?! внешн)/, sort: "battery" },
  { id: "gaming", re: /(^|\s)игр|игров|гейм|game|киберспорт/, category: "laptops", needs: ["gaming"] },
  { id: "study", re: /учеб|учит|студент|школ|универ|институт|колледж|офис|для работы|по работе|документ|удаленк/, category: "laptops" },
  { id: "kid", re: /ребенк|ребенок|детск|детям|сын|дочь|дочк|школьник|внук/, sort: "cheap" },
  { id: "music", re: /музык|меломан|слушать|для звука/, category: "audio" },
  { id: "gift", re: /подар|на день рождения|(^|\s)на др(\s|$)|новый год|8 марта|23 февраля/ },
];

const BRAND_ALIASES: [RegExp, string][] = [
  [/apple|эпл|эппл|айфон|iphone|макбук|macbook|айпад|ipad|airpods|эйрподс|аймак/, "Apple"],
  [/samsung|самсунг|галакси|galaxy/, "Samsung"],
  [/xiaomi|сяоми|ксиаоми|ксиоми|редми|redmi/, "Xiaomi"],
  [/honor|хонор/, "Honor"],
  [/huawei|хуавей|хуавэй/, "Huawei"],
  [/lenovo|леново|thinkpad/, "Lenovo"],
  [/asus|асус|(^|\s)rog(\s|$)|zenbook|зенбук/, "ASUS"],
  [/acer|эйсер|асер/, "Acer"],
  [/(^|\s)dell(\s|$)|делл/, "Dell"],
  [/(^|\s)hp(\s|$)|хьюлетт|эйч\s?пи/, "HP"],
  [/(^|\s)msi(\s|$)|мси/, "MSI"],
  [/sony|сони/, "Sony"],
  [/(^|\s)jbl(\s|$)|джибиэль/, "JBL"],
  [/bose|бозе|боуз/, "Bose"],
  [/marshall|маршал/, "Marshall"],
  [/google|гугл|pixel|пиксел/, "Google"],
  [/garmin|гармин/, "Garmin"],
  [/anker|анкер/, "Anker"],
];

/** Русские названия моделей → слова из названий товаров */
const TRANSLIT: Record<string, string> = {
  айфон: "iphone", айфона: "iphone", айфоне: "iphone", эйрподс: "airpods", аирподс: "airpods", эйрподсы: "airpods",
  галакси: "galaxy", макбук: "macbook", макбука: "macbook", айпад: "ipad", айпада: "ipad", про: "pro", макс: "max",
  ультра: "ultra", эйр: "air", эир: "air", аир: "air", плюс: "plus", мини: "mini", бадс: "buds", бадсы: "buds",
  вотч: "watch", вач: "watch", сяоми: "xiaomi", ксиоми: "xiaomi", ксиаоми: "xiaomi", редми: "redmi", нот: "note",
  пиксель: "pixel", пиксел: "pixel", зенбук: "zenbook", флип: "flip", чардж: "charge", чарж: "charge", сони: "sony",
  самсунг: "samsung", хонор: "honor", хуавей: "huawei", леново: "lenovo", асус: "asus", эйсер: "acer", асер: "acer",
  делл: "dell", маршал: "marshall", маршалл: "marshall", гармин: "garmin", анкер: "anker", бозе: "bose", джибиэль: "jbl",
  аиртег: "airtag", эйртег: "airtag", айртег: "airtag", эиртег: "airtag", форераннер: "forerunner", тинкпад: "thinkpad",
  синкпад: "thinkpad", гугл: "google", рог: "rog", зефирус: "zephyrus", виктус: "victus", идеапад: "ideapad",
  аспайр: "aspire", мажор: "major", бэнд: "band", бенд: "band", таб: "tab", пад: "pad", серия: "series", карбон: "carbon",
  фе: "fe", флекс: "flex", квайткомфорт: "quietcomfort", эпл: "apple", эппл: "apple",
};

/** Слова, которые знает помощник: по ним исправляются опечатки */
const VOCAB = [
  ...("смартфон смартфоны телефон телефоны ноутбук ноутбуки планшет планшеты наушники колонка колонки часы браслет трекер " +
    "пауэрбанк аккумулятор доставка доставки оплата оплатить возврат вернуть гарантия заказ заказы отменить статус курьер " +
    "самовывоз рассрочка кредит скидка скидки промокод подарок сравнить сравни отличие разница дешевле подешевле дороже " +
    "подороже бюджет камера камерой память памяти оперативка шумоподавление шумоподавлением автономность батарея экран " +
    "игровой игры игр учебы учеба студент работы рисования стилус спорт бега пробежки плавания водозащита регистрация " +
    "пароль аккаунт профиль удалить поддержка оператор жалоба контакты реквизиты самсунг сяоми айфон айпад макбук эйрподс " +
    "хонор хуавей леново асус эйсер сони маршал гугл пиксель гармин анкер покажи привет спасибо больше другие лучше хочу " +
    "нужен какой какие наличии сколько стоит цена недорогой недорогие лучший мощный компактный большой ребенка подарок " +
    "отзывы корзина избранное характеристики сравнение похожие аналоги беспроводные накладные вкладыши смарт бренд бренды " +
    "бренда производитель марка фирма другой другие работает работать работу работа сломался пришел пришла привезли " +
    "доставили заказал заказала купил купила нужны нужно смотрю выбрать посоветуйте подскажите можно хороший хорошая " +
    "хорошей новый новые телефона телефону ноута ноуты пляжа бега").split(" "),
];

const SPEC_Q: { re: RegExp; keys: string[]; label: string }[] = [
  { re: /оперативн|озу|(^|\s)ram(\s|$)/, keys: ["ОЗУ"], label: "оперативная память" },
  { re: /памят|сколько места|накопител|ssd|(^|\s)гб(\s|$)/, keys: ["Память", "SSD"], label: "память" },
  { re: /камер|мегапиксел|(^|\s)мп(\s|$)/, keys: ["Камера"], label: "камера" },
  { re: /автоном|батаре|сколько (работает|держит)|держит заряд|емкост/, keys: ["Автономность", "Ёмкость", "Батарея"], label: "автономность" },
  { re: /экран|диагонал|дисплей|дюйм/, keys: ["Экран"], label: "экран" },
  { re: /шумо/, keys: ["Шумоподавление"], label: "шумоподавление" },
  { re: /gps|навигац/, keys: ["GPS"], label: "GPS" },
  { re: /влаго|воды|водо|ip6|защит/, keys: ["Защита"], label: "защита" },
  { re: /процессор|(^|\s)чип|cpu/, keys: ["Процессор", "Чип"], label: "процессор" },
  { re: /видеокарт|gpu|rtx/, keys: ["Видео"], label: "видеокарта" },
  { re: /стилус|(^|\s)pen(\s|$)|перо/, keys: ["Стилус"], label: "стилус" },
  { re: /корпус|материал/, keys: ["Корпус"], label: "корпус" },
  { re: /порт|разъем|usb/, keys: ["Порты"], label: "порты" },
  { re: /мощност|ватт|быстр(ая|ой) заряд/, keys: ["Мощность"], label: "мощность" },
];
const PRICE_Q = /(^|\s)цен|сколько стоит|стоит|почем|стоимост/;
const STOCK_Q = /налич|есть ли|остал|можно купить|когда появ/;

const COMPARE_Q = /сравн|(^|\s)vs(\s|$)|против|отлича|разниц|что лучше|какой лучше|кто лучше|(^|\s)или(\s|$)/;
const MORE_Q = /^(а\s+)?(еще|покажи еще|покажи больше|больше вариантов|другие|другие варианты|еще варианты|следующие|дальше|остальные|что еще)/;
const CHEAPER_Q = /подешевл|дешевле|бюджетнее|экономнее|слишком дорого|дороговато|дорого/;
const PRICIER_Q = /подорож|дороже|получше|помощнее|мощнее|покруче|лучше|топовее/;
const OTHER_BRAND_Q = /друг(ой|ие|ого|ую) (бренд|производител|марк|фирм)|не (эт(от|а)|такой) (бренд|марка|фирма)/;
const ANY_BRAND_Q = /любой бренд|любая марка|бренд (не важен|неважен)|без разницы|не важно какой/;
const SIMILAR_Q = /похож|аналог|альтернатив|подобн|что-то такое же|вместо (него|нее)/;
const ORDINAL: [RegExp, number][] = [
  [/перв/, 0],
  [/втор/, 1],
  [/трет/, 2],
];

/* ─── разбор вопроса ─── */

type Parsed = {
  category?: string;
  kind?: (typeof KINDS)[number];
  brands: string[];
  exclude: string[];
  min?: number;
  max?: number;
  needs: Need[];
  minStorage?: number;
  minRam?: number;
  sort?: SortKey;
  purpose?: (typeof PURPOSES)[number];
};

const MONEY_UNIT = String.raw`(к(?![а-я])|k(?![a-z])|тыс[а-я]*\.?|т\.?\s?р\.?|руб[а-я]*\.?|р\.?(?![а-я])|₽)`;
const NOT_MONEY = String.raw`(?!\s*(гб|gb|тб|tb|мп|гц|hz|ч(?![а-я])|час|дюйм|"|мач|ма|вт|мм|шт|лет|год|дн|ден|мин|%))`;
/** «60 000», «60000», «1,5» — пробелы только между тройками цифр, чтобы «до 50 256 гб» не склеилось */
const NUMBER = String.raw`(\d{1,3}(?:\s\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)(?!\d)`;
const NUM = NUMBER + String.raw`\s*` + MONEY_UNIT + "?" + NOT_MONEY;

function rubles(n: string, unit?: string) {
  let v = Number(n.replace(/\s/g, "").replace(",", "."));
  if (!Number.isFinite(v)) return undefined;
  if (unit && /^(к|k|тыс|т)/.test(unit)) v *= 1000;
  else if (!unit && v < 1000) v *= 1000; // «до 50» — это 50 000: дешевле 1000 ₽ техники нет
  return Math.round(v);
}

/** «до 50к», «от 30 до 60 тыс», «около 80 000», «за 20» → рубли */
export function parseBudget(t: string): { min?: number; max?: number } {
  const range = t.match(new RegExp(String.raw`(?:от|с)\s*${NUMBER}\s*${MONEY_UNIT}?\s*(?:до|-|–)\s*${NUM}`));
  if (range) {
    const unit = range[2] ?? range[4];
    return { min: rubles(range[1], unit), max: rubles(range[3], unit) };
  }
  const dash = t.match(new RegExp(String.raw`(\d+)\s*[-–]\s*(\d+)\s*${MONEY_UNIT}`));
  if (dash) return { min: rubles(dash[1], dash[3]), max: rubles(dash[2], dash[3]) };
  const around = t.match(new RegExp(String.raw`(?:около|примерно|в районе|порядка|где-?то|плюс-?минус)\s*${NUM}`));
  if (around) {
    const v = rubles(around[1], around[2]);
    return v ? { min: Math.round(v * 0.85), max: Math.round(v * 1.15) } : {};
  }
  const max = t.match(new RegExp(String.raw`(?:до|дешевле|не дороже|в пределах|максимум|бюджет|за|не больше|меньше|уложиться в)\s*${NUM}`));
  const min = t.match(new RegExp(String.raw`(?:от|дороже|минимум|не меньше|не дешевле)\s*${NUM}`));
  if (max || min) return { max: max ? rubles(max[1], max[2]) : undefined, min: min ? rubles(min[1], min[2]) : undefined };
  // «50к», «30 тысяч» без предлога — это потолок
  const bare = t.match(new RegExp(String.raw`(?:^|\s)${NUMBER}\s*(к(?![а-я])|k(?![a-z])|тыс[а-я]*\.?|руб[а-я]*\.?|₽)`));
  if (bare) return { max: rubles(bare[1], bare[2]) };
  if (/^\d[\d\s]{3,}$/.test(t)) return { max: rubles(t) };
  return {};
}

function parse(t: string): Parsed {
  const kind = KINDS.find((k) => k.re.test(t));
  const purpose = PURPOSES.find((p) => p.re.test(t));
  const category = CATEGORIES.find((c) => c.re.test(t))?.slug ?? kind?.category;

  const brands: string[] = [];
  const exclude: string[] = [];
  for (const [re, brand] of BRAND_ALIASES) {
    const m = t.match(re);
    if (!m || m.index === undefined) continue;
    const before = t.slice(Math.max(0, m.index - 8), m.index);
    (/(кроме|(^|\s)не|без)\s*$/.test(before) ? exclude : brands).push(brand);
  }

  const needs = NEED_RULES.filter((r) => r.re.test(t)).map((r) => r.need);
  if (kind) needs.push(kind.need);
  // «наушники для игр» — это не игровой ноутбук
  const gamingIsLaptop = category === "laptops" || (!category && purpose?.id === "gaming");
  const filteredNeeds = needs.filter((n) => n !== "gaming" || gamingIsLaptop || category === undefined);

  let minStorage: number | undefined;
  let minRam: number | undefined;
  for (const m of t.matchAll(/(\d+)\s*(гб|gb|тб|tb)(\s*(оперативн|озу|ram))?/g)) {
    const gb = Number(m[1]) * (/т|t/.test(m[2]) ? 1024 : 1);
    if (m[3] || (gb <= 32 && /оперативн|озу|ram/.test(t))) minRam = gb;
    else if (gb >= 32) minStorage = gb;
  }
  if (/много памяти|большой памят|памяти побольше|побольше памяти|больше памяти/.test(t)) minStorage ??= 256;

  let sort: SortKey | undefined;
  if (/дешев|бюджетн|недорог|подешевле|эконом|самый простой|попроще/.test(t)) sort = "cheap";
  else if (/лучш|топ|флагман|мощн|самый дорог|премиум|максимальн|самый крут|навороч/.test(t)) sort = "top";
  else if (/больш(им|ой) экран|большой диагонал|крупн/.test(t)) sort = "screen";
  else if (/компактн|маленьк|небольш|легк|в карман|одной рукой/.test(t)) sort = "compact";
  sort ??= purpose?.sort;

  return { category, kind, brands, exclude, ...parseBudget(t), needs: [...new Set(filteredNeeds)], minStorage, minRam, sort, purpose };
}

/* ─── товары ─── */

const BRAND_TOKENS = new Set(BRAND_ALIASES.map(([, b]) => b.toLowerCase()));

const LOOKALIKE: Record<string, string> = { а: "a", в: "b", е: "e", к: "k", м: "m", н: "h", о: "o", р: "p", с: "s", т: "t", у: "y", х: "x" };

/** Слова вопроса, подготовленные для поиска модели: «айфон 17про 256 гб» → iphone 17 pro 256gb, «с25» → s25 */
function modelTokens(t: string) {
  const prepared = t.replace(/(\d+)\s*(гб|gb)/g, "$1gb").replace(/(\d+)\s*(тб|tb)/g, "$1tb");
  return words(prepared)
    .map((w) => TRANSLIT[w] ?? (/\d/.test(w) && /^[а-я]{1,2}\d+$/.test(w) ? [...w].map((c) => LOOKALIKE[c] ?? c).join("") : w))
    .flatMap((w) => [w, ...splitAlnum(w)]);
}

type Match = { items: Item[]; exact: boolean };

/** Ищет конкретную модель по словам названия. exact — нашлась одна модель, а не несколько похожих */
function findModels(t: string, items: Item[]): Match | null {
  const counts = new Map<string, number>();
  for (const it of items) for (const tok of it.tokens) counts.set(tok, (counts.get(tok) ?? 0) + 1);
  const q = [...new Set(modelTokens(t).filter((w) => counts.has(w)))];
  // одних чисел и объёма памяти мало: «512 гб» — это характеристика, а не модель.
  // Но «xiaomi 15» и «honor 400» — модели: число рядом с брендом считается
  const withBrand = q.some((w) => BRAND_TOKENS.has(w));
  // слова-категории («смартфон», «наушники») в названии товара — не модель
  // (названия моделей латиницей — «iphone», «airpods» — сюда не попадают)
  const generic = (w: string) => /^[а-я-]+$/.test(w) && (CATEGORIES.some((c) => c.re.test(w)) || KINDS.some((k) => k.re.test(w)));
  const isWord = (w: string) => !BRAND_TOKENS.has(w) && !/^\d+(gb|tb)$/.test(w) && (withBrand || !/^\d+$/.test(w)) && !generic(w);
  if (!q.some(isWord)) return null;

  const scored = items
    .map((it) => {
      const hits = q.filter((w) => it.tokens.includes(w));
      const own = hits.filter((w) => !BRAND_TOKENS.has(w));
      const core = it.base.filter((w) => !BRAND_TOKENS.has(w) && !/^\d+(gb|tb)$/.test(w));
      const coreHit = core.filter((w) => q.includes(w) || (splitAlnum(w).length > 0 && splitAlnum(w).every((p) => q.includes(p)))).length;
      const distinctive = own.some((w) => isWord(w) && (counts.get(w) ?? 99) <= 3) || (own.length >= 2 && own.some(isWord));
      return { it, coverage: hits.length / q.length, precision: core.length ? coreHit / core.length : 0, ok: own.some(isWord) && distinctive };
    })
    .filter((s) => s.ok && s.coverage >= 0.6);
  if (!scored.length) return null;

  const best = Math.max(...scored.map((s) => s.coverage));
  const top = scored.filter((s) => s.coverage === best).sort((a, b) => b.precision - a.precision);
  if (top.length === 1 || top[0].precision === 1) return { items: [top[0].it], exact: true };
  return { items: top.slice(0, 3).map((s) => s.it), exact: false };
}

const fullName = (it: Item) => (it.name.toLowerCase().startsWith(it.brand.toLowerCase()) ? it.name : `${it.brand} ${it.name}`);

function specText(key: string, value: string) {
  return /^(да|нет)$/i.test(value) ? `${key.toLowerCase()}: ${value.toLowerCase()}` : value;
}

const NOTE_KEYS: Partial<Record<Need | SortKey, string[]>> = {
  camera: ["Камера"],
  battery: ["Автономность", "Ёмкость"],
  anc: ["Шумоподавление"],
  gaming: ["Видео", "Процессор"],
  gps: ["GPS", "Автономность"],
  water: ["Защита"],
  stylus: ["Стилус", "Чип"],
  storage: ["Память", "SSD"],
  screen: ["Экран"],
  compact: ["Экран"],
  fast: ["Экран"],
  oled: ["Экран"],
};

function note(it: Item, focus: (Need | SortKey | undefined)[]) {
  const keys = [...new Set([...focus.flatMap((f) => (f ? (NOTE_KEYS[f] ?? []) : [])), ...Object.keys(it.specs)])];
  const parts = keys.filter((k) => it.specs[k]).map((k) => specText(k, it.specs[k]));
  if (it.f.stylus === "separate" && focus.includes("stylus")) parts.unshift("Apple Pencil — отдельно");
  return parts.slice(0, 3).join(" · ");
}

const toProduct = (it: Item, focus: (Need | SortKey | undefined)[] = []): AssistantProduct => ({
  slug: it.slug,
  name: it.name,
  brand: it.brand,
  price: formatPrice(it.price),
  image: it.image,
  inStock: it.available > 0,
  note: note(it, focus),
});

const rub = (n: number) => `${n.toLocaleString("ru-RU")} ₽`;

function fits(it: Item, q: Parsed | AssistantContext) {
  const needs = q.needs ?? [];
  if (q.category && it.category !== q.category) return false;
  if (q.brands?.length && !q.brands.includes(it.brand)) return false;
  if (q.exclude?.includes(it.brand)) return false;
  if (q.min && it.price < q.min * 100) return false;
  if (q.max && it.price > q.max * 100) return false;
  if (q.minStorage && (it.f.storage ?? 0) < q.minStorage) return false;
  if (q.minRam && (it.f.ram ?? 0) < q.minRam) return false;
  for (const n of needs) {
    const ok = {
      anc: it.f.anc === true,
      gps: it.f.gps === true,
      water: it.f.water === true,
      stylus: it.f.stylus === true || it.f.stylus === "separate",
      gaming: it.category !== "laptops" || Boolean(it.f.gpu),
      oled: it.f.oled === true,
      fast: (it.f.hz ?? 60) >= 120,
      headphones: it.f.kind === "tws" || it.f.kind === "overear",
      tws: it.f.kind === "tws",
      overear: it.f.kind === "overear",
      speaker: it.f.kind === "speaker",
      watch: it.f.kind === "watch",
      band: it.f.kind === "band",
      tag: it.f.kind === "tag",
      powerbank: it.f.kind === "powerbank",
    }[n];
    if (!ok) return false;
  }
  return true;
}

function effectiveSort(q: { sort?: SortKey; max?: number; min?: number; needs?: Need[]; category?: string }): SortKey {
  if (q.sort) return q.sort;
  if (q.needs?.includes("gaming") && q.category !== "laptops") return "top";
  if (q.max && !q.min) return "fit";
  return "popular";
}

function rank(list: Item[], sort: SortKey) {
  const cmp: Record<SortKey, (a: Item, b: Item) => number> = {
    popular: (a, b) => b.sold - a.sold || a.price - b.price,
    cheap: (a, b) => a.price - b.price,
    top: (a, b) => b.price - a.price,
    fit: (a, b) => b.price - a.price,
    camera: (a, b) => (b.f.camera ?? 0) - (a.f.camera ?? 0) || a.price - b.price,
    battery: (a, b) => (b.f.batteryH ?? 0) - (a.f.batteryH ?? 0) || a.price - b.price,
    screen: (a, b) => (b.f.screen ?? 0) - (a.f.screen ?? 0) || a.price - b.price,
    compact: (a, b) => (a.f.screen ?? 99) - (b.f.screen ?? 99) || a.price - b.price,
    storage: (a, b) => (b.f.storage ?? 0) - (a.f.storage ?? 0) || a.price - b.price,
  };
  return [...list].sort((a, b) => Number(b.available > 0) - Number(a.available > 0) || cmp[sort](a, b));
}

const catalogSort = (s: SortKey): Sort => (s === "cheap" ? "price_asc" : s === "top" || s === "fit" ? "price_desc" : "popular");

function catalogLink(q: AssistantContext, total: number) {
  const href = catalogHref({
    ...parseFilters({}),
    category: q.category,
    brands: q.brands ?? [],
    min: q.min,
    max: q.max,
    inStock: true,
    sort: catalogSort(q.sort ?? "popular"),
  });
  return { label: total > 3 ? `Все ${total} в каталоге` : "Открыть в каталоге", href };
}

const BUDGET_STEPS: Record<string, number[]> = {
  smartphones: [30_000, 60_000, 100_000],
  laptops: [60_000, 90_000, 150_000],
  tablets: [20_000, 40_000, 70_000],
  audio: [10_000, 20_000, 30_000],
  wearables: [5_000, 15_000, 40_000],
};

const NEED_CHIPS: Record<string, [Need | SortKey, string][]> = {
  smartphones: [["camera", "С хорошей камерой"], ["storage", "Побольше памяти"], ["compact", "Компактный"]],
  laptops: [["gaming", "Для игр"], ["cheap", "Для учёбы подешевле"]],
  tablets: [["stylus", "Со стилусом"], ["cheap", "Для ребёнка"]],
  audio: [["anc", "С шумоподавлением"], ["speaker", "Колонку"], ["battery", "Чтобы долго работали"]],
  wearables: [["gps", "С GPS для бега"], ["band", "Фитнес-браслет"], ["powerbank", "Внешний аккумулятор"]],
};

function searchChips(ctx: AssistantContext, total: number, shown: Item[]) {
  const chips: string[] = [];
  if (total > (ctx.offset ?? 0) + shown.length) chips.push("Покажи ещё");
  if (!ctx.max && ctx.category && shown.length >= 2) {
    // порог бюджета, который реально отсекает часть показанного
    const lo = Math.min(...shown.map((it) => it.price));
    const hi = Math.max(...shown.map((it) => it.price));
    const step = BUDGET_STEPS[ctx.category]?.filter((s) => s * 100 > lo && s * 100 < hi).at(-1);
    if (step) chips.push(`До ${rub(step)}`);
  }
  if (shown.length) chips.push("Подешевле");
  const speakers = ctx.needs?.includes("speaker");
  for (const [key, label] of NEED_CHIPS[ctx.category ?? ""] ?? []) {
    if (chips.length >= 4) break;
    if (ctx.needs?.includes(key as Need) || ctx.sort === key) continue;
    if (speakers && key === "anc") continue;
    chips.push(label);
  }
  if (shown.length >= 2) chips.push("Сравни первые два");
  return chips.slice(0, 5);
}

const REFINE_SEARCH = ["Подешевле", "Подороже", "Другой бренд", "Покажи ещё"];

/* ─── ответы ─── */

type Reply = AssistantReply;
const reply = (intent: string, r: Omit<Reply, "intent" | "answered"> & { answered?: boolean }): Reply => ({ answered: true, ...r, intent });

type SearchInput = AssistantContext & { purpose?: string; kindForms?: Forms; keepBudget?: boolean };

function search(items: Item[], q: SearchInput, headline?: string): Reply {
  const sort = effectiveSort(q);
  // в контекст для браузера — только поля AssistantContext
  const ctx: AssistantContext = {
    category: q.category,
    brands: q.brands,
    exclude: q.exclude,
    min: q.min,
    max: q.max,
    needs: q.needs,
    minStorage: q.minStorage,
    minRam: q.minRam,
    sort,
    offset: q.offset ?? 0,
  };
  const forms: Forms = q.kindForms ?? CATEGORIES.find((c) => c.slug === q.category)?.forms ?? ["товар", "товара", "товаров"];
  const focus: (Need | SortKey | undefined)[] = [...(q.needs ?? []), sort];

  let matching = rank(items.filter((it) => fits(it, ctx)), sort);
  let inStock = matching.filter((it) => it.available > 0);
  let relaxed: string | undefined;

  if (!inStock.length) {
    // ничего не подошло — ослабляем условия по одному и честно говорим, что изменили
    const what = forms[2];
    const tries: [string, AssistantContext][] = [];
    const brandTry = (): [string, AssistantContext] | null =>
      ctx.brands?.length ? [`${capital(what)} ${ctx.brands.join(", ")}${budgetText(ctx)} нет. Другие бренды:`, { ...ctx, brands: [] }] : null;
    // после «подешевле»/«подороже» важнее цена, чем бренд: сначала пробуем другие бренды
    if (q.keepBudget) {
      const b = brandTry();
      if (b) tries.push(b);
    }
    if (ctx.max || ctx.min) {
      tries.push([`${capital(what)}${budgetText(ctx)} в наличии нет. Ближайшие по цене:`, { ...ctx, min: undefined, max: undefined, sort: ctx.max ? "cheap" : "top" }]);
    }
    if (ctx.needs?.length || ctx.minStorage || ctx.minRam) {
      const label = (ctx.needs ?? []).map((n) => NEED_LABEL[n]).filter(Boolean).join(", ") || "с такими характеристиками";
      tries.push([`${capital(what)} ${label} в наличии нет. Похожие:`, { ...ctx, needs: ctx.needs?.filter((n) => !NEED_LABEL[n]), minStorage: undefined, minRam: undefined }]);
    }
    if (!q.keepBudget) {
      const b = brandTry();
      if (b) tries.push(b);
    }
    for (const [text, relaxedCtx] of tries) {
      const list = rank(items.filter((it) => fits(it, relaxedCtx) && it.available > 0), effectiveSort(relaxedCtx));
      if (list.length) {
        relaxed = text;
        Object.assign(ctx, relaxedCtx, { sort: effectiveSort(relaxedCtx) });
        matching = list;
        inStock = list;
        break;
      }
    }
    if (!relaxed) {
      if (matching.length) {
        const shown = matching.slice(0, 3);
        return reply("search:out-of-stock", {
          text: `${capital(forms[2])} с такими условиями сейчас нет в наличии. Вот что бывает — можно добавить в избранное:`,
          products: shown.map((it) => toProduct(it, focus)),
          ctx: { ...ctx, shown: shown.map((it) => it.slug) },
          chips: ["Подешевле", "Другой бренд"],
          refine: REFINE_SEARCH,
        });
      }
      return reply("search:empty", {
        text: "Ничего подходящего не нашлось. Попробуйте другой бренд, бюджет или категорию.",
        chips: ["Смартфоны", "Ноутбуки", "Наушники", "Смарт-часы"],
        ctx,
        refine: REFINE_SEARCH,
      });
    }
  }

  if ((ctx.offset ?? 0) > 0 && (ctx.offset ?? 0) >= inStock.length) {
    return reply("search:no-more", {
      text: "Больше вариантов с такими условиями нет — это всё, что есть в наличии. Можно изменить бюджет, бренд или требования.",
      ctx: { ...ctx, offset: Math.max(0, (ctx.offset ?? 0) - 3) },
      chips: ["Подороже", "Другой бренд", "Любой бренд"],
      refine: REFINE_SEARCH,
    });
  }
  const offset = ctx.offset ?? 0;
  const shown = inStock.slice(offset, offset + 3);
  ctx.offset = offset;
  ctx.shown = shown.map((it) => it.slug);

  const total = inStock.length;
  const brandTxt = ctx.brands?.length ? ` ${ctx.brands.join(", ")}` : "";
  const needTxt =
    (ctx.needs ?? [])
      .map((n) => NEED_LABEL[n])
      .filter(Boolean)
      .map((l) => ` ${l}`)
      .join("") +
    (ctx.minRam ? ` с оперативной памятью от ${ctx.minRam} ГБ` : "") +
    (ctx.minStorage ? ` с памятью от ${ctx.minStorage >= 1024 ? `${ctx.minStorage / 1024} ТБ` : `${ctx.minStorage} ГБ`}` : "");
  const budget = budgetText(ctx);
  const order: Record<SortKey, string> = {
    popular: shown.some((it) => it.sold > 0) ? "Чаще всего покупают" : "От доступных к дорогим",
    cheap: "Начну с доступных",
    top: "Начну с самых продвинутых",
    fit: "Лучшее, что укладывается в бюджет",
    camera: "Сначала — с камерой наибольшего разрешения",
    battery: "Сначала — те, что дольше работают без подзарядки",
    screen: "Сначала — с самым большим экраном",
    compact: "Сначала — самые компактные",
    storage: "Сначала — с самой большой памятью",
  };
  const head =
    relaxed ??
    (offset > 0
      ? `Ещё варианты (${offset + 1}–${offset + shown.length} из ${total}):`
      : `${headline ? `${headline} ` : ""}Нашёл ${total} ${pluralize(total, forms)}${brandTxt}${needTxt}${budget} в наличии. ${order[ctx.sort ?? "popular"]}:`);
  const advice = offset === 0 && q.purpose && ADVICE[q.purpose] ? `\n${ADVICE[q.purpose]}` : "";
  const ask = offset === 0 && !ctx.max && !ctx.min && !ctx.brands?.length && !ctx.needs?.length && total > 3 ? "\nПодскажите бюджет или что важнее — сужу выбор." : "";

  return reply(`search:${ctx.category ?? "all"}`, {
    text: head + advice + ask,
    products: shown.map((it) => toProduct(it, focus)),
    links: [catalogLink(ctx, total)],
    chips: searchChips(ctx, total, shown),
    ctx,
    refine: REFINE_SEARCH,
  });
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** «до 60 000 ₽»; после «подешевле» граница на рубль ниже цены — пишем «дешевле 35 990 ₽» */
function budgetText(q: { min?: number; max?: number }) {
  const max = q.max ? ((q.max + 1) % 10 === 0 ? ` дешевле ${rub(q.max + 1)}` : ` до ${rub(q.max)}`) : "";
  const min = q.min ? ((q.min - 1) % 10 === 0 ? ` дороже ${rub(q.min - 1)}` : ` от ${rub(q.min)}`) : "";
  return min && max ? `${min}${max}` : min || max;
}

/** Подборка без категории: по одному лучшему товару из нескольких категорий */
function mixed(items: Item[], q: Parsed, intro: string): Reply {
  const sort = effectiveSort(q);
  const pool = rank(items.filter((it) => fits(it, { ...q, category: undefined }) && it.available > 0), sort);
  const picked: Item[] = [];
  for (const it of pool) if (!picked.some((p) => p.category === it.category) && picked.length < 3) picked.push(it);
  const budget = q.max ? ` до ${rub(q.max)}` : "";
  return reply("search:mixed", {
    text: picked.length ? `${intro}${budget}. Для начала — по одному варианту из разных разделов:` : `${intro}${budget} в наличии ничего нет — попробуйте бюджет побольше.`,
    products: picked.map((it) => toProduct(it, [sort])),
    chips: ["Наушники", "Смарт-часы", "Колонка", "Планшет"].map((c) => (q.max ? `${c} до ${rub(q.max)}` : c)),
    ctx: { min: q.min, max: q.max, sort, shown: picked.map((it) => it.slug) },
    refine: ["Подешевле", "Подороже"],
  });
}

function productAnswer(it: Item, t: string, items: Item[]): Reply {
  const name = fullName(it);
  const stockTxt = it.available > 0 ? "есть в наличии" : "сейчас нет в наличии";
  const ctx: AssistantContext = { category: it.category, product: it.slug, shown: [it.slug] };
  const links = [{ label: "Открыть товар", href: `/product/${it.slug}` }];
  const similar = rank(
    items.filter((o) => o.category === it.category && o.slug !== it.slug && o.available > 0 && Math.abs(o.price - it.price) <= it.price * 0.3),
    "popular",
  ).slice(0, 2);
  const chips = [similar[0] ? `Сравни с ${fullName(similar[0])}` : null, "Похожие подешевле", "Доставка"].filter(Boolean) as string[];

  const spec = SPEC_Q.find((s) => s.re.test(t));
  if (spec) {
    const key = spec.keys.find((k) => it.specs[k]);
    if (!key) {
      return reply("product:no-spec", {
        text: `В карточке ${name} нет данных про ${spec.label}. Записал вопрос — уточним и добавим. Пока можно спросить в поддержке.`,
        products: [toProduct(it)],
        links: [...links, { label: "Спросить в поддержке", href: "/support?topic=OTHER" }],
        ctx,
        answered: false,
      });
    }
    return reply("product:spec", {
      text: `${name}: ${spec.label} — ${it.specs[key].toLowerCase() === "да" ? "есть" : it.specs[key].toLowerCase() === "нет" ? "нет" : it.specs[key]}. Цена ${formatPrice(it.price)}, ${stockTxt}.`,
      products: [toProduct(it)],
      links,
      chips,
      ctx,
      refine: ["Похожие подешевле", "Сравни с похожим"],
    });
  }
  if (STOCK_Q.test(t) && it.available === 0) {
    return reply("product:stock", {
      text: `${name} сейчас нет в наличии. Добавьте в избранное, чтобы не потерять. Похожие, которые есть:`,
      products: [toProduct(it), ...similar.map((o) => toProduct(o))],
      links,
      ctx: { ...ctx, shown: [it.slug, ...similar.map((o) => o.slug)] },
      refine: ["Похожие подешевле"],
    });
  }
  const specsLine = Object.entries(it.specs)
    .map(([k, v]) => `${k}: ${v}`)
    .join(", ");
  return reply(PRICE_Q.test(t) ? "product:price" : STOCK_Q.test(t) ? "product:stock" : "product", {
    text: `${name} — ${formatPrice(it.price)}, ${stockTxt}.${specsLine ? ` ${specsLine}.` : ""}`,
    products: [toProduct(it)],
    links,
    chips,
    ctx,
    refine: ["Похожие подешевле", "Сравни с похожим"],
  });
}

function compareAnswer(a: Item, b: Item): Reply {
  const rows: [string, string, string][] = [
    ["Цена", formatPrice(a.price), formatPrice(b.price)],
    ["Наличие", a.available > 0 ? "есть" : "нет", b.available > 0 ? "есть" : "нет"],
  ];
  for (const key of [...new Set([...Object.keys(a.specs), ...Object.keys(b.specs)])]) rows.push([key, a.specs[key] ?? "—", b.specs[key] ?? "—"]);

  const an = fullName(a);
  const bn = fullName(b);
  const facts: string[] = [];
  if (a.price !== b.price) {
    const [cheap, dear] = a.price < b.price ? [an, bn] : [bn, an];
    facts.push(`${cheap} дешевле ${dear} на ${formatPrice(Math.abs(a.price - b.price))}.`);
  }
  const numeric: [keyof Item["f"], string, (v: number) => string][] = [
    ["storage", "Больше памяти", (v) => (v >= 1024 ? `${v / 1024} ТБ` : `${v} ГБ`)],
    ["ram", "Больше оперативной памяти", (v) => `${v} ГБ`],
    ["camera", "Камера с большим разрешением", (v) => `${v} Мп`],
    ["batteryH", "Дольше работает без подзарядки", (v) => (v >= 48 ? `${Math.round(v / 24)} дн.` : `${v} ч`)],
    ["screen", "Экран больше", (v) => `${v}″`],
    ["hz", "Плавнее экран", (v) => `${v} Гц`],
  ];
  for (const [key, label, fmt] of numeric) {
    const va = a.f[key] as number | undefined;
    const vb = b.f[key] as number | undefined;
    if (va && vb && va !== vb) facts.push(`${label} — у ${va > vb ? an : bn} (${fmt(Math.max(va, vb))} против ${fmt(Math.min(va, vb))}).`);
  }
  const flags: [keyof Item["f"], string][] = [
    ["anc", "Шумоподавление"],
    ["gps", "GPS"],
    ["water", "Защита от воды"],
  ];
  for (const [key, label] of flags) {
    if (a.f[key] && !b.f[key]) facts.push(`${label} есть только у ${an}.`);
    if (b.f[key] && !a.f[key]) facts.push(`${label} есть только у ${bn}.`);
  }
  if (a.category !== b.category) facts.push("Это товары из разных разделов, сравнивать их можно только по цене.");

  return reply("compare", {
    text: `Сравниваю ${an} и ${bn}.\n${facts.slice(0, 4).join("\n") || "По характеристикам из карточек разницы почти нет."}`,
    compare: { head: [an, bn], rows },
    products: [toProduct(a), toProduct(b)],
    ctx: { category: a.category === b.category ? a.category : undefined, shown: [a.slug, b.slug], product: a.slug },
    chips: [`Подробнее про ${an}`, `Подробнее про ${bn}`],
    refine: ["Похожие модели", "Похожие подешевле"],
  });
}

function findCompare(t: string, items: Item[], prev?: AssistantContext): [Item, Item] | null {
  const bySlug = (s?: string) => items.find((it) => it.slug === s);
  if (/(^|\s)(их|эти|этих|обе|оба|между ними|первые два|первый и второй)(\s|$)/.test(t) && (prev?.shown?.length ?? 0) >= 2) {
    const a = bySlug(prev!.shown![0]);
    const b = bySlug(prev!.shown![1]);
    if (a && b) return [a, b];
  }
  const stripped = t.replace(/сравни(ть)?|сравнение|что лучше|какой лучше|кто лучше|чем отлича(ет|ют)ся|в чем разница|разница между|отличия|отличие|против|(^|\s)vs(\s|$)/g, " ");
  const parts = stripped
    .split(/\s(?:или|и|с|со|от|vs)\s|,/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    const a = findModels(parts[0], items);
    const b = findModels(parts[parts.length - 1], items);
    if (a && b && a.items[0].slug !== b.items[0].slug) return [a.items[0], b.items[0]];
  }
  // «с этим» — сравнить с товаром, о котором говорили
  if (prev?.product && parts.length >= 1) {
    const other = findModels(stripped, items);
    const current = bySlug(prev.product);
    if (other && current && other.items[0].slug !== current.slug) return [current, other.items[0]];
  }
  // «что лучше apple или samsung» — по одной модели каждого бренда в одной категории
  const brands = BRAND_ALIASES.filter(([re]) => re.test(t)).map(([, b]) => b);
  if (brands.length >= 2) {
    const category = CATEGORIES.find((c) => c.re.test(t))?.slug ?? prev?.category ?? "smartphones";
    const { min, max } = parseBudget(t);
    const pick = (brand: string) => rank(items.filter((it) => it.brand === brand && it.category === category && fits(it, { min, max })), max ? "fit" : "popular")[0];
    const a = pick(brands[0]);
    const b = pick(brands[1]);
    if (a && b) return [a, b];
  }
  return null;
}

async function orderStatus(t: string): Promise<Reply> {
  const user = await getCurrentUser();
  if (!user) {
    return reply("order-status:guest", {
      text: "Статус заказа виден в личном кабинете — он обновляется сразу, как заказ меняет статус. Войдите, и я покажу последний заказ.",
      links: [{ label: "Войти", href: "/login?next=/account/orders" }],
    });
  }
  const number = Number(t.match(/(?:ts-?|№|номер\s*)(\d{2,})/)?.[1] ?? t.match(/заказ\D{0,3}(\d{2,})/)?.[1]);
  const where = Number.isFinite(number) && number > 0 ? and(eq(schema.orders.userId, user.id), eq(schema.orders.number, number)) : eq(schema.orders.userId, user.id);
  const [last] = await db
    .select({ id: schema.orders.id, number: schema.orders.number, status: schema.orders.status, total: schema.orders.total })
    .from(schema.orders)
    .where(where)
    .orderBy(desc(schema.orders.createdAt))
    .limit(1);
  if (!last) {
    return reply("order-status:none", {
      text: number ? `Заказа с номером ${number} в вашем аккаунте нет. Проверьте номер в письме или откройте список заказов.` : "Заказов у вас пока нет. Подобрать что-нибудь?",
      links: [{ label: "Мои заказы", href: "/account/orders" }],
      chips: START_CHIPS.slice(0, 3),
    });
  }
  return reply("order-status", {
    text: `Заказ TS-${last.number} на ${formatPrice(last.total)} — «${statusLabel[last.status]}».`,
    links: [
      { label: "Открыть заказ", href: `/account/orders/${last.id}` },
      { label: "Все заказы", href: "/account/orders" },
    ],
  });
}

async function delivery(): Promise<Reply> {
  const city = await getCity();
  const d = deliveryInfo(city);
  return reply("delivery", {
    text: `${city}: курьером — ${d.courier}${d.courierPrice ? `, ${formatPrice(d.courierPrice)}` : ", бесплатно"}; самовывоз — ${d.pickup}, бесплатно. Итоговая сумма с доставкой видна до оплаты. Город можно сменить в шапке сайта.`,
    links: [{ label: "Условия доставки", href: "/delivery" }],
  });
}

/** Сколько всего помощник узнал в тексте: категории, бренды, модели, темы */
function signals(t: string, items: Item[]) {
  const q = parse(t);
  return (
    (q.category ? 2 : 0) +
    q.brands.length +
    q.needs.length +
    (q.purpose ? 1 : 0) +
    (findModels(t, items) ? 2 : 0) +
    (TOPICS.some((tp) => tp.re.test(t)) ? 2 : 0) +
    (SMALL_TALK.some((s) => s.re.test(t)) ? 1 : 0) +
    (SPEC_Q.some((s) => s.re.test(t)) ? 1 : 0) +
    ([MORE_Q, CHEAPER_Q, PRICIER_Q, OTHER_BRAND_Q, ANY_BRAND_Q, SIMILAR_Q, COMPARE_Q].some((re) => re.test(t)) ? 2 : 0)
  );
}

/**
 * Опечатки и раскладка: исправленный вариант берём, только если в нём помощник узнаёт больше,
 * чем в исходном, — так «не работает» не превратится в «не работы».
 */
function prepare(raw: string, items: Item[]) {
  const original = normalize(raw);
  const vocab = [...VOCAB, ...Object.keys(TRANSLIT), ...new Set(items.flatMap((it) => it.base).filter((w) => w.length >= 4 && !/\d/.test(w)))];
  const variants = [original, correctWords(original, vocab)];
  if (!/[а-я]/.test(original) && /[a-z]{3,}/.test(original)) {
    const ru = normalize(fromWrongLayout(raw));
    variants.push(ru, correctWords(ru, vocab));
  }
  let best = original;
  let bestScore = signals(original, items);
  for (const v of variants.slice(1)) {
    const score = signals(v, items);
    if (score > bestScore) {
      best = v;
      bestScore = score;
    }
  }
  return best;
}

export async function answer(input: string, prev?: AssistantContext): Promise<AssistantReply> {
  if (!normalize(input)) return reply("empty", { text: "Напишите, что ищете — например «наушники до 10 000 ₽».", chips: START_CHIPS });
  const items = await loadItems();
  const t = prepare(input, items);
  const q = parse(t);
  const model = findModels(t, items);
  const shopping = Boolean(q.category || q.brands.length || model);

  // ─── разговор ───
  if (t.length <= 40 && !shopping) {
    const talk = SMALL_TALK.find((s) => s.re.test(t));
    if (talk) return reply("smalltalk", { text: talk.text, chips: START_CHIPS, links: /не помог/.test(talk.text) ? [{ label: "Написать в поддержку", href: "/support" }] : undefined });
  }
  if (/^(не то|не это|неправильно|ты не понял|не понял|не так|мимо)/.test(t)) {
    return reply("clarify", { text: "Понял, это не то. Уточните, что поправить: бюджет, бренд, размер или назначение — или выберите ниже.", chips: prev?.category ? REFINE_SEARCH : START_CHIPS });
  }

  // ─── чему научили в админке ───
  const faq = await matchFaq(t);
  if (faq && faq.score >= 0.8) return faqReply(faq.row);

  // ─── сравнение ───
  if (COMPARE_Q.test(t)) {
    const pair = findCompare(t, items, prev);
    if (pair) return compareAnswer(pair[0], pair[1]);
    if (/(^|\s)(их|эти|этих|первые два|между ними)(\s|$)/.test(t)) {
      return reply("compare:need-two", { text: "Чтобы сравнить, нужны две модели. Назовите их — например «сравни AirPods 4 и AirPods Pro 3»." });
    }
  }

  // ─── правила магазина ───
  const topic = TOPICS.find((tp) => tp.re.test(t));
  // «доставка и оплата» — два ответа в одном
  if (topic?.id === "payment" && TOPICS.find((tp) => tp.id === "delivery")!.re.test(t)) {
    const d = await delivery();
    const p = topic.reply!;
    return reply("topic:delivery+payment", { text: `${d.text}\n${p.text}`, links: [...(d.links ?? []), ...(p.links ?? [])] });
  }
  if (topic) {
    if (topic.id === "order-status") return orderStatus(t);
    if (topic.id === "delivery") return delivery();
    if (topic.reply) return reply(`topic:${topic.id}`, topic.reply);
  }

  // ─── уточнения к прошлому ответу ───
  const prevItems = (prev?.shown ?? []).map((s) => items.find((it) => it.slug === s)).filter((it): it is Item => Boolean(it));
  const ordinal = ORDINAL.find(([re]) => re.test(t));
  const pointed = ordinal && prevItems[ordinal[1]] && /(перв|втор|трет)(ый|ой|ого|ому|ая|ую)/.test(t) ? prevItems[ordinal[1]] : undefined;
  const focusProduct = pointed ?? (prev?.product ? items.find((it) => it.slug === prev.product) : undefined);

  // ─── конкретная модель ───
  if (model?.exact) return productAnswer(model.items[0], t, items);
  if (!model && focusProduct && (SPEC_Q.some((s) => s.re.test(t)) || PRICE_Q.test(t) || STOCK_Q.test(t) || pointed)) {
    return productAnswer(focusProduct, t, items);
  }
  if (!q.category && focusProduct && SIMILAR_Q.test(t)) {
    const cheaper = /дешев/.test(t);
    return search(
      items.filter((it) => it.slug !== focusProduct.slug),
      {
        category: focusProduct.category,
        max: cheaper ? Math.floor(focusProduct.price / 100) - 1 : Math.round((focusProduct.price * 1.3) / 100),
        min: cheaper ? undefined : Math.round((focusProduct.price * 0.7) / 100),
        sort: cheaper ? "fit" : "popular",
      },
      `Похожие на ${fullName(focusProduct)}.`,
    );
  }

  // ─── подбор ───
  const hasDetails = Boolean(q.brands.length || q.exclude.length || q.min || q.max || q.needs.length || q.sort || q.minStorage || q.minRam || q.purpose);
  const followUp = prev && (prev.category || prev.shown?.length) && !q.category;

  if (followUp && MORE_Q.test(t)) return search(items, { ...prev, offset: (prev.offset ?? 0) + 3 });
  if (followUp && OTHER_BRAND_Q.test(t)) {
    const brands = [...new Set(prevItems.map((it) => it.brand))];
    return search(items, { ...prev, brands: [], exclude: [...new Set([...(prev.exclude ?? []), ...brands])], offset: 0 });
  }
  if (followUp && ANY_BRAND_Q.test(t)) return search(items, { ...prev, brands: [], exclude: [], offset: 0 });
  if (followUp && !q.min && !q.max && CHEAPER_Q.test(t)) {
    const floor = prevItems.length ? Math.min(...prevItems.map((it) => it.price)) / 100 : undefined;
    return search(items, { ...prev, max: floor ? Math.ceil(floor) - 1 : prev.max, min: undefined, sort: "fit", offset: 0, keepBudget: true });
  }
  if (followUp && !q.min && !q.max && PRICIER_Q.test(t) && !COMPARE_Q.test(t)) {
    const ceil = prevItems.length ? Math.max(...prevItems.map((it) => it.price)) / 100 : undefined;
    return search(items, { ...prev, min: ceil ? Math.floor(ceil) + 1 : prev.min, max: undefined, sort: "cheap", offset: 0, keepBudget: true });
  }

  if (q.category || hasDetails) {
    const category = q.category ?? (followUp ? prev.category : undefined) ?? q.purpose?.category;
    const merged: SearchInput = followUp
      ? {
          ...prev,
          category,
          brands: q.brands.length ? q.brands : prev.brands,
          exclude: q.exclude.length ? q.exclude : prev.exclude,
          min: q.min ?? (q.max ? undefined : prev.min),
          max: q.max ?? (q.min ? undefined : prev.max),
          needs: [...new Set([...(prev.needs ?? []), ...q.needs, ...(q.purpose?.needs ?? [])])],
          minStorage: q.minStorage ?? prev.minStorage,
          minRam: q.minRam ?? prev.minRam,
          sort: q.sort ?? (q.max || q.min ? undefined : prev.sort),
          offset: 0,
          shown: undefined,
          product: undefined,
          purpose: q.purpose?.id,
        }
      : {
          category,
          brands: q.brands,
          exclude: q.exclude,
          min: q.min,
          max: q.max,
          needs: [...new Set([...q.needs, ...(q.purpose?.needs ?? [])])],
          minStorage: q.minStorage,
          minRam: q.minRam,
          sort: q.sort,
          purpose: q.purpose?.id,
        };
    // игровые требования — только к ноутбукам; игровой смартфон или планшет — просто самый мощный
    if (merged.category && merged.category !== "laptops") {
      merged.needs = merged.needs?.filter((n) => n !== "gaming");
      if (q.purpose?.id === "gaming") merged.sort ??= "top";
    }
    const kind = q.kind ?? KINDS.find((k) => merged.needs?.includes(k.need));
    if (kind) merged.kindForms = kind.forms;

    if (!merged.category && !merged.brands?.length && (q.purpose?.id === "gift" || q.purpose?.id === "kid" || q.max || q.min)) {
      return mixed(items, { ...q, needs: [] }, q.purpose?.id === "gift" ? "Подберём подарок" : q.purpose?.id === "kid" ? "Для ребёнка" : "Что есть");
    }
    return search(items, merged);
  }

  // несколько похожих моделей: «airpods», «galaxy s25»
  if (model) {
    return reply("product:list", {
      text: `Нашёл ${model.items.length} ${pluralize(model.items.length, ["модель", "модели", "моделей"])}. Уточните, какая интересует, — расскажу подробнее или сравню:`,
      products: model.items.map((it) => toProduct(it)),
      ctx: { category: model.items[0].category, shown: model.items.map((it) => it.slug) },
      chips: model.items.length >= 2 ? ["Сравни первые два", ...model.items.map((it) => fullName(it))].slice(0, 4) : undefined,
      refine: ["Покажи ещё"],
    });
  }

  if (faq && faq.score >= 0.55) return faqReply(faq.row);

  return reply("unknown", {
    text: "Пока не знаю ответа на этот вопрос — записал его, чтобы научиться. Попробуйте спросить иначе, например «ноутбук для учёбы до 70 000» или «сравни AirPods 4 и AirPods Pro 3». Или напишите людям в поддержку.",
    chips: START_CHIPS,
    links: [{ label: "Написать в поддержку", href: "/support" }],
    answered: false,
  });
}

function faqReply(row: { id: string; answer: string; linkLabel: string | null; linkHref: string | null }): Reply {
  return reply(`faq:${row.id}`, {
    text: row.answer,
    links: row.linkHref ? [{ label: row.linkLabel || "Подробнее", href: row.linkHref }] : undefined,
  });
}

/** Для проверки разбора вопроса в тестах и в админке */
export const internals = { prepare: (t: string) => loadItems().then((items) => prepare(t, items)), parse, parseBudget };
