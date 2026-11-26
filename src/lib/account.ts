/**
 * Удаление аккаунта самим покупателем (раздел 9 Политики).
 *
 * Строку users не удаляем: на неё ссылаются заказы (их храним 3 года для возвратов и гарантии)
 * и отзывы (остаются с подписью «Покупатель»). Вместо этого стираем всё личное:
 * имя, почту, пароль, телефон, фото, привязку к Яндекс ID, адреса, избранное, корзину, подписку.
 * Все сессии перестают действовать сразу (session_version + 1).
 */
import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { OrderStatus } from "@/db/schema";
import { unusablePasswordHash } from "./password";
import { removeUpload } from "./uploads";
import { recordConsents, type ConsentEntry } from "./consents";
import { changeStatus } from "./orders";
import { anonymizedEmail } from "./deleted-account";

/** Оплачены, но ещё не получены: пока они есть, удалять аккаунт нельзя — не сможем связаться по доставке и возврату */
const IN_PROGRESS: OrderStatus[] = ["PAID", "ASSEMBLING", "SHIPPING"];

export async function ordersBlockingDeletion(userId: string) {
  return db
    .select({ number: schema.orders.number })
    .from(schema.orders)
    .where(and(eq(schema.orders.userId, userId), inArray(schema.orders.status, IN_PROGRESS)));
}

export async function deleteAccount(userId: string) {
  const { orders, users } = schema;

  // неоплаченные заказы отменяем, чтобы снять резерв товара
  const unpaid = await db
    .select({ id: orders.id })
    .from(orders)
    .where(and(eq(orders.userId, userId), eq(orders.status, "PENDING_PAYMENT")));
  for (const o of unpaid) await changeStatus(o.id, "CANCELLED", userId);

  const passwordHash = await unusablePasswordHash();
  const email = anonymizedEmail(userId);

  const avatarUrl = await db.transaction(async (tx) => {
    const [before] = await tx
      .select({ avatarUrl: users.avatarUrl, marketingOptIn: users.marketingOptIn })
      .from(users)
      .where(eq(users.id, userId))
      .for("update");
    if (!before) return null;

    await tx
      .update(users)
      .set({
        email,
        name: "Покупатель",
        passwordHash,
        phone: null,
        googleId: null,
        yandexId: null,
        avatarUrl: null,
        emailVerifiedAt: null,
        marketingOptIn: false,
        deletedAt: new Date(),
        sessionVersion: sql`${users.sessionVersion} + 1`,
      })
      .where(eq(users.id, userId));

    await tx.delete(schema.addresses).where(eq(schema.addresses.userId, userId));
    await tx.delete(schema.favorites).where(eq(schema.favorites.userId, userId));
    await tx.delete(schema.cartItems).where(eq(schema.cartItems.userId, userId));
    await tx.delete(schema.passwordResets).where(eq(schema.passwordResets.userId, userId));
    await tx.delete(schema.emailVerifications).where(eq(schema.emailVerifications.userId, userId));
    // журнал входов храним 6 месяцев для защиты от взлома, но без почты
    await tx.update(schema.authEvents).set({ email }).where(eq(schema.authEvents.userId, userId));

    const withdrawn: ConsentEntry[] = [{ kind: "PERSONAL_DATA", granted: false }];
    if (before.marketingOptIn) withdrawn.push({ kind: "MARKETING", granted: false });
    await recordConsents(userId, "account_deleted", withdrawn, tx);
    return before.avatarUrl;
  });

  await removeUpload(avatarUrl);
}
