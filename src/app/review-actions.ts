"use server";

import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, schema } from "@/db";
import { getCurrentUser, STAFF_ROLES } from "@/lib/auth";
import { limitByIp, tooManyMessage } from "@/lib/rate-limit";
import { purchaseOf, HIDE_REASONS, type HideReason } from "@/lib/reviews";
import { reviewSchema, type ActionState } from "@/lib/validation";
import { sendMail } from "@/lib/mail";
import { reviewHiddenMail } from "@/lib/mail/templates";
import { isDeletedEmail } from "@/lib/deleted-account";

/** Новый отзыв или правка своего. Только для тех, кто купил товар. */
export async function submitReview(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { error: "Войдите, чтобы оставить отзыв" };
  // сотрудники магазина отзывов не пишут — так обещано в пользовательском соглашении
  if (STAFF_ROLES.includes(user.role)) return { error: "Сотрудники магазина не оставляют отзывы" };

  const raw = { productId: String(fd.get("productId") ?? ""), rating: String(fd.get("rating") ?? ""), text: String(fd.get("text") ?? "") };
  const parsed = reviewSchema.safeParse(raw);
  if (!parsed.success) return { fieldErrors: parsed.error.flatten().fieldErrors, values: { text: raw.text, rating: raw.rating } };

  const byIp = await limitByIp("review");
  if (!byIp.ok) return { error: tooManyMessage(byIp.retryAfter) };

  const orderId = await purchaseOf(user.id, parsed.data.productId);
  if (!orderId) return { error: "Отзыв можно оставить после покупки этого товара" };

  await db
    .insert(schema.reviews)
    .values({ productId: parsed.data.productId, userId: user.id, orderId, rating: parsed.data.rating, text: parsed.data.text })
    .onConflictDoUpdate({
      target: [schema.reviews.userId, schema.reviews.productId],
      // исправленный отзыв снова виден всем; если в нём опять нарушение, модератор скроет его с новой причиной
      set: { rating: parsed.data.rating, text: parsed.data.text, orderId, hidden: false, hiddenReason: null, updatedAt: new Date() },
    });

  revalidatePath("/", "layout");
  return { ok: true, message: "Спасибо! Отзыв опубликован", nonce: Date.now() };
}

/** Автор удаляет свой отзыв */
export async function deleteReview(fd: FormData) {
  const user = await getCurrentUser();
  if (!user) return;
  const parsedId = z.uuid().safeParse(fd.get("id"));
  if (!parsedId.success) return;
  // where с userId — чужой отзыв так не удалить
  await db.delete(schema.reviews).where(and(eq(schema.reviews.id, parsedId.data), eq(schema.reviews.userId, user.id)));
  revalidatePath("/", "layout");
}

/**
 * Сотрудник скрывает отзыв — только по одной из причин из соглашения (оскорбления, чужие данные, реклама, не о товаре).
 * Отрицательная оценка причиной не бывает. Автору уходит письмо с причиной.
 */
export async function hideReview(fd: FormData) {
  const user = await getCurrentUser();
  if (!user || !STAFF_ROLES.includes(user.role)) return;
  const parsed = z
    .object({ id: z.uuid(), reason: z.enum(Object.keys(HIDE_REASONS) as [HideReason, ...HideReason[]]) })
    .safeParse({ id: fd.get("id"), reason: fd.get("reason") });
  if (!parsed.success) return;

  const [review] = await db
    .update(schema.reviews)
    .set({ hidden: true, hiddenReason: parsed.data.reason })
    .where(eq(schema.reviews.id, parsed.data.id))
    .returning({ userId: schema.reviews.userId, productId: schema.reviews.productId });
  if (!review) return;

  const [author, product] = await Promise.all([
    db.query.users.findFirst({ where: eq(schema.users.id, review.userId), columns: { email: true, name: true } }),
    db.query.products.findFirst({ where: eq(schema.products.id, review.productId), columns: { brand: true, name: true, slug: true } }),
  ]);
  if (author && product && !isDeletedEmail(author.email)) {
    const m = reviewHiddenMail(author.name, `${product.brand} ${product.name}`, product.slug, HIDE_REASONS[parsed.data.reason]);
    await sendMail(author.email, m.subject, m.html, m.text);
  }
  revalidatePath("/", "layout");
}
