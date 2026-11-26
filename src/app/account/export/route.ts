/**
 * «Скачать мои данные» (ст. 14 закона № 152-ФЗ — право знать, какие данные о вас обрабатываются).
 * Всё, что связано с аккаунтом, одним JSON-файлом. Хеш пароля и служебные поля не отдаём.
 */
import { asc, desc, eq, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { getCurrentUser } from "@/lib/auth";

export async function GET() {
  const me = await getCurrentUser();
  if (!me) return Response.json({ error: "Войдите в аккаунт" }, { status: 401 });

  const { users, addresses, orders, favorites, products, cartItems, reviews, supportTickets, consents, authEvents } = schema;
  const [profile, myAddresses, myOrders, myFavorites, myCart, myReviews, myTickets, myConsents, myLogins] = await Promise.all([
    db.query.users.findFirst({
      where: eq(users.id, me.id),
      columns: {
        id: true,
        email: true,
        name: true,
        phone: true,
        role: true,
        avatarUrl: true,
        emailVerifiedAt: true,
        ageGroup: true,
        marketingOptIn: true,
        consentVersion: true,
        createdAt: true,
        updatedAt: true,
      },
      extras: {
        loginWithYandex: sql<boolean>`${users.yandexId} is not null`.as("login_with_yandex"),
      },
    }),
    db
      .select({
        label: addresses.label,
        city: addresses.city,
        street: addresses.street,
        apartment: addresses.apartment,
        comment: addresses.comment,
        isDefault: addresses.isDefault,
        createdAt: addresses.createdAt,
      })
      .from(addresses)
      .where(eq(addresses.userId, me.id))
      .orderBy(asc(addresses.createdAt)),
    db.query.orders.findMany({
      where: eq(orders.userId, me.id),
      orderBy: desc(orders.createdAt),
      columns: { userId: false },
      with: {
        items: { columns: { nameAtPurchase: true, priceAtPurchase: true, qty: true } },
        payments: { columns: { amount: true, status: true, provider: true, createdAt: true } },
        events: { columns: { fromStatus: true, toStatus: true, createdAt: true } },
      },
    }),
    db
      .select({ product: products.name, brand: products.brand, addedAt: favorites.createdAt })
      .from(favorites)
      .innerJoin(products, eq(products.id, favorites.productId))
      .where(eq(favorites.userId, me.id)),
    db
      .select({ product: products.name, brand: products.brand, qty: cartItems.qty })
      .from(cartItems)
      .innerJoin(products, eq(products.id, cartItems.productId))
      .where(eq(cartItems.userId, me.id)),
    db
      .select({ product: products.name, rating: reviews.rating, text: reviews.text, hidden: reviews.hidden, hiddenReason: reviews.hiddenReason, createdAt: reviews.createdAt })
      .from(reviews)
      .innerJoin(products, eq(products.id, reviews.productId))
      .where(eq(reviews.userId, me.id)),
    db
      .select({
        number: supportTickets.number,
        topic: supportTickets.topic,
        orderNumber: supportTickets.orderNumber,
        message: supportTickets.message,
        status: supportTickets.status,
        ip: supportTickets.ip,
        createdAt: supportTickets.createdAt,
      })
      .from(supportTickets)
      .where(or(eq(supportTickets.userId, me.id), eq(supportTickets.email, me.email))),
    db
      .select({ kind: consents.kind, granted: consents.granted, version: consents.version, source: consents.source, ip: consents.ip, userAgent: consents.userAgent, createdAt: consents.createdAt })
      .from(consents)
      .where(eq(consents.userId, me.id))
      .orderBy(asc(consents.createdAt)),
    db
      .select({ type: authEvents.type, ip: authEvents.ip, device: authEvents.device, createdAt: authEvents.createdAt })
      .from(authEvents)
      .where(eq(authEvents.userId, me.id))
      .orderBy(desc(authEvents.createdAt)),
  ]);

  const data = {
    exportedAt: new Date().toISOString(),
    about: "Данные о вас в TechStore. Что и зачем мы храним — /legal/privacy",
    profile,
    addresses: myAddresses,
    orders: myOrders,
    favorites: myFavorites,
    cart: myCart,
    reviews: myReviews,
    supportTickets: myTickets,
    consents: myConsents,
    logins: myLogins,
  };

  const date = new Date().toISOString().slice(0, 10);
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="techstore-my-data-${date}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
