import {
  pgTable,
  pgEnum,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  uuid,
  uniqueIndex,
  index,
  primaryKey,
  check,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";

// ─── Перечисления ────────────────────────────────────────────────
export const roleEnum = pgEnum("role", ["CUSTOMER", "MANAGER", "ADMIN"]);

export const orderStatusEnum = pgEnum("order_status", [
  "PENDING_PAYMENT", // ожидает оплаты
  "PAID", // оплачен
  "ASSEMBLING", // собирается
  "SHIPPING", // в доставке
  "DELIVERED", // доставлен
  "CANCELLED", // отменён
]);

export const paymentStatusEnum = pgEnum("payment_status", [
  "PENDING",
  "PAID",
  "FAILED",
  "REFUNDED",
]);

export const paymentProviderEnum = pgEnum("payment_provider", ["MOCK", "YOOKASSA", "SBP"]);

export const deliveryMethodEnum = pgEnum("delivery_method", ["COURIER", "PICKUP"]);

/** Возрастная группа при регистрации. Младше 14 лет регистрация закрыта, поэтому такого значения нет */
export const ageGroupEnum = pgEnum("age_group", ["ADULT", "TEEN"]);

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

// ─── Пользователи ────────────────────────────────────────────────
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  name: text("name").notNull(),
  phone: text("phone"),
  role: roleEnum("role").notNull().default("CUSTOMER"),
  /**
   * sub из Google. Вход через Google убран (199-ФЗ, ст. 13.55 КоАП): колонка больше не заполняется,
   * но и не удаляется — это данные пользователей, удалять их без решения владельца нельзя.
   * При удалении аккаунта обнуляется.
   */
  googleId: text("google_id").unique(),
  /** id из Яндекс ID (login.yandex.ru/info → id) */
  yandexId: text("yandex_id").unique(),
  /** null — аккаунт создан до выбора возраста при регистрации */
  ageGroup: ageGroupEnum("age_group"),
  /** Согласие на новости и скидки. По умолчанию выключено */
  marketingOptIn: boolean("marketing_opt_in").notNull().default(false),
  /** Редакция согласия на обработку ПДн, которую человек принял последней (CONSENT_VERSION) */
  consentVersion: text("consent_version"),
  /** Последний вход или регистрация. Согласие действует не дольше 5 лет с последнего входа (scripts/retention.mjs) */
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  /** Аккаунт удалён владельцем: личные данные стёрты, строка осталась для заказов и отзывов */
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  /** /uploads/avatars/… — квадрат 320×320 WebP */
  avatarUrl: text("avatar_url"),
  /** когда человек перешёл по ссылке из письма; null — почта не подтверждена */
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  /**
   * Номер «поколения» сессий. Лежит и в токене сессии; если не совпадает с этим полем,
   * сессия недействительна. Увеличиваем при смене пароля, смене роли и «Выйти на других устройствах».
   */
  sessionVersion: integer("session_version").notNull().default(0),
  /** Когда покупателю предложили скидку за отказ от отмены. Предложение — один раз на человека */
  retentionOfferAt: timestamp("retention_offer_at", { withTimezone: true }),
  ...timestamps,
});

export const addresses = pgTable("addresses", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  /** Подпись для выбора: «Дом», «Работа» */
  label: text("label").notNull().default("Дом"),
  city: text("city").notNull(),
  street: text("street").notNull(),
  apartment: text("apartment"),
  comment: text("comment"),
  isDefault: boolean("is_default").notNull().default(false),
  ...timestamps,
});

// ─── Каталог ─────────────────────────────────────────────────────
export const categories = pgTable("categories", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  parentId: uuid("parent_id").references((): AnyPgColumn => categories.id, {
    onDelete: "set null",
  }),
  ...timestamps,
});

export const products = pgTable(
  "products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    brand: text("brand").notNull(),
    description: text("description").notNull().default(""),
    /** Цена в копейках, целым числом — без ошибок округления (12999000 = 129 990 ₽) */
    price: integer("price").notNull(),
    /** Характеристики различаются по типу техники, поэтому JSON */
    specs: jsonb("specs").$type<Record<string, string>>().notNull().default({}),
    isActive: boolean("is_active").notNull().default(true),
    ...timestamps,
  },
  (t) => [index("products_category_idx").on(t.categoryId), index("products_brand_idx").on(t.brand)],
);

export const productImages = pgTable("product_images", {
  id: uuid("id").primaryKey().defaultRandom(),
  productId: uuid("product_id")
    .notNull()
    .references(() => products.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  position: integer("position").notNull().default(0),
});

export const stock = pgTable("stock", {
  productId: uuid("product_id")
    .primaryKey()
    .references(() => products.id, { onDelete: "cascade" }),
  quantity: integer("quantity").notNull().default(0),
  /** Зарезервировано под неоплаченные заказы (15 минут) */
  reserved: integer("reserved").notNull().default(0),
  updatedAt: timestamps.updatedAt,
});

export const authEventEnum = pgEnum("auth_event", [
  "REGISTER",
  "LOGIN",
  "LOGIN_FAILED",
  "PASSWORD_RESET",
  "PASSWORD_CHANGED",
  "SESSIONS_REVOKED",
  "EMAIL_VERIFIED",
]);

/** Журнал входов: когда, откуда и с какого устройства. Видит только админ. */
export const authEvents = pgTable(
  "auth_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    type: authEventEnum("type").notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
    device: text("device"),
    createdAt: timestamps.createdAt,
  },
  (t) => [
    index("auth_events_user_idx").on(t.userId),
    index("auth_events_created_idx").on(t.createdAt),
    // для подсчёта неудачных входов по email за последние минуты
    index("auth_events_email_idx").on(t.email, t.createdAt),
  ],
);

/** Ссылки «Забыли пароль?». Храним только хеш токена — утечка таблицы не даст войти. */
export const passwordResets = pgTable(
  "password_resets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamps.createdAt,
  },
  (t) => [index("password_resets_user_idx").on(t.userId)],
);

/** Ссылки «Подтвердите почту». Как и со сбросом пароля, храним только хеш токена. */
export const emailVerifications = pgTable(
  "email_verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamps.createdAt,
  },
  (t) => [index("email_verifications_user_idx").on(t.userId)],
);

// ─── Избранное ───────────────────────────────────────────────────
export const favorites = pgTable(
  "favorites",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    createdAt: timestamps.createdAt,
  },
  (t) => [primaryKey({ columns: [t.userId, t.productId] })],
);

// ─── Корзина и заказы ────────────────────────────────────────────
export const cartItems = pgTable(
  "cart_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    qty: integer("qty").notNull().default(1),
    ...timestamps,
  },
  (t) => [uniqueIndex("cart_user_product_uq").on(t.userId, t.productId)],
);

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Человекочитаемый номер: TS-000123 */
    number: integer("number").generatedAlwaysAsIdentity({ startWith: 1000 }).notNull().unique(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    status: orderStatusEnum("status").notNull().default("PENDING_PAYMENT"),
    /** К оплате: товары + доставка − скидка, в копейках */
    total: integer("total").notNull(),
    /** Скидка, которую предложили вместо отмены заказа (уже вычтена из total) */
    discount: integer("discount").notNull().default(0),
    /** Сколько вернули на карту по уже оплаченному заказу (скидка после оплаты) */
    refunded: integer("refunded").notNull().default(0),
    deliveryMethod: deliveryMethodEnum("delivery_method").notNull().default("COURIER"),
    deliveryPrice: integer("delivery_price").notNull().default(0),
    contactName: text("contact_name").notNull().default(""),
    contactPhone: text("contact_phone").notNull().default(""),
    comment: text("comment"),
    /** Копия адреса на момент заказа — если пользователь потом изменит адрес, заказ не поменяется */
    addressSnapshot: jsonb("address_snapshot")
      .$type<{ city: string; street: string; apartment?: string | null; comment?: string | null }>()
      .notNull(),
    reservedUntil: timestamp("reserved_until", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("orders_user_idx").on(t.userId), index("orders_status_idx").on(t.status)],
);

export const orderItems = pgTable("order_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  orderId: uuid("order_id")
    .notNull()
    .references(() => orders.id, { onDelete: "cascade" }),
  productId: uuid("product_id")
    .notNull()
    .references(() => products.id, { onDelete: "restrict" }),
  /** Название и цена фиксируются на момент покупки */
  nameAtPurchase: text("name_at_purchase").notNull(),
  priceAtPurchase: integer("price_at_purchase").notNull(),
  qty: integer("qty").notNull(),
});

/** Суммы во всех таблицах — в копейках */
export const payments = pgTable("payments", {
  id: uuid("id").primaryKey().defaultRandom(),
  // У заказа может быть несколько попыток оплаты: после отказа банка создаём новую
  orderId: uuid("order_id")
    .notNull()
    .references(() => orders.id, { onDelete: "cascade" }),
  provider: paymentProviderEnum("provider").notNull().default("MOCK"),
  externalId: text("external_id").unique(),
  amount: integer("amount").notNull(),
  /** Куда отправить покупателя для оплаты (страница шлюза) */
  payUrl: text("pay_url"),
  status: paymentStatusEnum("status").notNull().default("PENDING"),
  ...timestamps,
});

/** История смены статусов — таймлайн для клиента и аудит для админа */
export const orderEvents = pgTable(
  "order_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    fromStatus: orderStatusEnum("from_status"),
    toStatus: orderStatusEnum("to_status").notNull(),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamps.createdAt,
  },
  (t) => [index("order_events_order_idx").on(t.orderId)],
);

// ─── Отзывы ──────────────────────────────────────────────────────
/** Отзыв можно оставить только на купленный товар — один на товар от покупателя */
export const reviews = pgTable(
  "reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** заказ, в котором товар куплен — подтверждение покупки */
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    rating: integer("rating").notNull(),
    text: text("text").notNull(),
    /** скрыт модератором */
    hidden: boolean("hidden").notNull().default(false),
    /** почему скрыт — автору уходит письмо с этой причиной */
    hiddenReason: text("hidden_reason"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("reviews_user_product_uq").on(t.userId, t.productId),
    index("reviews_product_idx").on(t.productId),
    check("reviews_rating_range", sql`${t.rating} between 1 and 5`),
  ],
);

// ─── Поддержка ───────────────────────────────────────────────────
export const supportTopicEnum = pgEnum("support_topic", ["ORDER", "DELIVERY", "RETURN", "PAYMENT", "SITE", "OTHER"]);
export const supportStatusEnum = pgEnum("support_status", ["OPEN", "ANSWERED", "CLOSED"]);

export const supportTickets = pgTable(
  "support_tickets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** номер обращения для клиента: №101 */
    number: integer("number").generatedAlwaysAsIdentity({ startWith: 100 }).notNull().unique(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    email: text("email").notNull(),
    topic: supportTopicEnum("topic").notNull().default("OTHER"),
    orderNumber: text("order_number"),
    message: text("message").notNull(),
    status: supportStatusEnum("status").notNull().default("OPEN"),
    ip: text("ip"),
    ...timestamps,
  },
  (t) => [index("support_tickets_status_idx").on(t.status), index("support_tickets_email_idx").on(t.email)],
);

// ─── Согласия ────────────────────────────────────────────────────
export const consentKindEnum = pgEnum("consent_kind", [
  "PERSONAL_DATA", // обработка персональных данных (152-ФЗ, ст. 9)
  "MARKETING", // новости и скидки (38-ФЗ «О рекламе», ст. 18)
  "PARENTAL", // законный представитель согласен (пользователю 14–17 лет)
]);

/**
 * Журнал согласий: кто, на какую редакцию документа, когда и откуда согласился или отозвал согласие.
 * Строки только добавляются — так видна вся история. Текущее состояние лежит в users.
 */
export const consents = pgTable(
  "consents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    kind: consentKindEnum("kind").notNull(),
    /** редакция документа (CONSENT_VERSION из src/content/legal.ts) */
    version: text("version").notNull(),
    /** true — дал согласие, false — отозвал */
    granted: boolean("granted").notNull(),
    /** где: register, yandex, checkout, profile, unsubscribe, account_deleted */
    source: text("source").notNull(),
    /** заказ, к которому относится согласие родителя на покупку */
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    ip: text("ip"),
    userAgent: text("user_agent"),
    createdAt: timestamps.createdAt,
  },
  (t) => [index("consents_user_idx").on(t.userId, t.createdAt)],
);

// ─── Регистрация по почте: заявка до ввода кода ──────────────────
/**
 * Аккаунт появляется только после 6-значного кода из письма. До этого данные формы лежат здесь:
 * 15 минут на ввод кода, 5 попыток. Код хранится только в виде HMAC — по дампу базы его не узнать.
 * Просроченные заявки удаляет scripts/retention.mjs (и сама регистрация при следующей заявке).
 */
export const pendingSignups = pgTable(
  "pending_signups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull().unique(),
    name: text("name").notNull(),
    passwordHash: text("password_hash").notNull(),
    ageGroup: ageGroupEnum("age_group").notNull(),
    marketingOptIn: boolean("marketing_opt_in").notNull().default(false),
    codeHash: text("code_hash").notNull(),
    attempts: integer("attempts").notNull().default(0),
    /** сколько раз отправляли код — не больше 5 на заявку */
    sends: integer("sends").notNull().default(1),
    lastSentAt: timestamp("last_sent_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /** куда вернуть после регистрации (?next=), только внутренний путь */
    next: text("next"),
    createdAt: timestamps.createdAt,
  },
  (t) => [index("pending_signups_expires_idx").on(t.expiresAt)],
);

// ─── Помощник: оценки и обучение ─────────────────────────────────
export const assistantFeedbackKindEnum = pgEnum("assistant_feedback_kind", [
  "UP", // 👍
  "DOWN", // 👎 «Не то»
  "UNANSWERED", // помощник не понял вопрос или ничего не нашёл
]);

/**
 * Анонимные оценки ответов и вопросы без ответа — по ним в админке видно, чему доучить помощника.
 * Без пользователя, IP и браузера; телефоны и почты в тексте заменяются на [скрыто]. Хранится 6 месяцев.
 */
export const assistantFeedback = pgTable(
  "assistant_feedback",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: assistantFeedbackKindEnum("kind").notNull(),
    question: text("question").notNull(),
    answer: text("answer"),
    /** какое правило ответило: catalog, delivery, fallback… */
    intent: text("intent"),
    /** разобрано в админке — больше не показываем в списке «Чему научить» */
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamps.createdAt,
  },
  (t) => [index("assistant_feedback_open_idx").on(t.resolvedAt, t.createdAt)],
);

/** Ответы, которым помощника научили в админке: если вопрос похож на одну из фраз — отвечаем этим текстом */
export const assistantFaq = pgTable("assistant_faq", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** фразы-примеры, по одной на строку */
  phrases: text("phrases").notNull(),
  answer: text("answer").notNull(),
  linkLabel: text("link_label"),
  /** только внутренний путь сайта, например /legal/returns */
  linkHref: text("link_href"),
  active: boolean("active").notNull().default(true),
  ...timestamps,
});

// ─── Связи (для удобных запросов db.query.*) ─────────────────────
export const usersRelations = relations(users, ({ many }) => ({
  addresses: many(addresses),
  orders: many(orders),
  cartItems: many(cartItems),
  favorites: many(favorites),
  reviews: many(reviews),
}));

export const reviewsRelations = relations(reviews, ({ one }) => ({
  user: one(users, { fields: [reviews.userId], references: [users.id] }),
  product: one(products, { fields: [reviews.productId], references: [products.id] }),
}));

export const favoritesRelations = relations(favorites, ({ one }) => ({
  user: one(users, { fields: [favorites.userId], references: [users.id] }),
  product: one(products, { fields: [favorites.productId], references: [products.id] }),
}));

export const addressesRelations = relations(addresses, ({ one }) => ({
  user: one(users, { fields: [addresses.userId], references: [users.id] }),
}));

export const categoriesRelations = relations(categories, ({ one, many }) => ({
  parent: one(categories, {
    fields: [categories.parentId],
    references: [categories.id],
    relationName: "tree",
  }),
  children: many(categories, { relationName: "tree" }),
  products: many(products),
}));

export const productsRelations = relations(products, ({ one, many }) => ({
  category: one(categories, { fields: [products.categoryId], references: [categories.id] }),
  images: many(productImages),
  stock: one(stock, { fields: [products.id], references: [stock.productId] }),
  reviews: many(reviews),
}));

export const productImagesRelations = relations(productImages, ({ one }) => ({
  product: one(products, { fields: [productImages.productId], references: [products.id] }),
}));

export const stockRelations = relations(stock, ({ one }) => ({
  product: one(products, { fields: [stock.productId], references: [products.id] }),
}));

export const cartItemsRelations = relations(cartItems, ({ one }) => ({
  user: one(users, { fields: [cartItems.userId], references: [users.id] }),
  product: one(products, { fields: [cartItems.productId], references: [products.id] }),
}));

export const ordersRelations = relations(orders, ({ one, many }) => ({
  user: one(users, { fields: [orders.userId], references: [users.id] }),
  items: many(orderItems),
  payments: many(payments),
  events: many(orderEvents),
}));

export const orderItemsRelations = relations(orderItems, ({ one }) => ({
  order: one(orders, { fields: [orderItems.orderId], references: [orders.id] }),
  product: one(products, { fields: [orderItems.productId], references: [products.id] }),
}));

export const paymentsRelations = relations(payments, ({ one }) => ({
  order: one(orders, { fields: [payments.orderId], references: [orders.id] }),
}));

export const orderEventsRelations = relations(orderEvents, ({ one }) => ({
  order: one(orders, { fields: [orderEvents.orderId], references: [orders.id] }),
  actor: one(users, { fields: [orderEvents.actorId], references: [users.id] }),
}));

export type User = typeof users.$inferSelect;
export type AgeGroup = (typeof ageGroupEnum.enumValues)[number];
export type ConsentKind = (typeof consentKindEnum.enumValues)[number];
export type Address = typeof addresses.$inferSelect;
export type Role = (typeof roleEnum.enumValues)[number];
export type OrderStatus = (typeof orderStatusEnum.enumValues)[number];
export type SupportTopic = (typeof supportTopicEnum.enumValues)[number];
export type SupportStatus = (typeof supportStatusEnum.enumValues)[number];
