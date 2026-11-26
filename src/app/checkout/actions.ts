"use server";

import { and, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db, schema } from "@/db";
import { requireUser } from "@/lib/auth";
import { getCart } from "@/lib/cart";
import { getCity } from "@/lib/city";
import { deliveryInfo } from "@/data/cities";
import { OrderError, placeOrder } from "@/lib/orders";
import { profileSchema, type ActionState } from "@/lib/validation";
import { mockPaymentsEnabled } from "@/lib/demo";
import { limitByIp, tooManyMessage } from "@/lib/rate-limit";
import { hasCurrentConsent, recordConsents, type ConsentEntry } from "@/lib/consents";
import { CONSENT_VERSION } from "@/content/legal";

const checkoutSchema = z
  .object({
    name: profileSchema.shape.name,
    phone: profileSchema.shape.phone.refine((v) => v !== "", "Укажите телефон — курьер позвонит"),
    delivery: z.enum(["COURIER", "PICKUP"]),
    addressId: z.string().optional(),
    street: z.string().trim().max(120).optional(),
    apartment: z.string().trim().max(20).optional(),
    addressComment: z.string().trim().max(200).optional(),
    comment: z.string().trim().max(500).optional(),
  })
  .refine((d) => d.delivery === "PICKUP" || (d.addressId && d.addressId !== "new") || (d.street && d.street.length >= 3), {
    path: ["street"],
    message: "Укажите улицу и дом",
  });

export async function submitCheckout(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser("/checkout");
  const raw = Object.fromEntries(
    ["name", "phone", "delivery", "addressId", "street", "apartment", "addressComment", "comment", "consent", "parental"].map((k) => [
      k,
      String(fd.get(k) ?? ""),
    ]),
  );
  const parsed = checkoutSchema.safeParse(raw);
  if (!parsed.success) return { fieldErrors: parsed.error.flatten().fieldErrors, values: raw };
  const d = parsed.data;

  if (!user.emailVerified) return { error: "Сначала подтвердите почту — ссылка в письме после регистрации", values: raw };

  // согласия проверяем на сервере: галочку в браузере можно убрать из формы
  const profile = await db.query.users.findFirst({
    where: eq(schema.users.id, user.id),
    columns: { consentVersion: true, ageGroup: true },
  });
  const needsConsent = !hasCurrentConsent(profile?.consentVersion);
  const teen = profile?.ageGroup === "TEEN";
  const consentErrors: Record<string, string[]> = {};
  if (needsConsent && raw.consent !== "on") consentErrors.consent = ["Без согласия на обработку данных мы не сможем доставить заказ"];
  if (teen && raw.parental !== "on") consentErrors.parental = ["Покупку нужно согласовать с родителем или законным представителем"];
  if (Object.keys(consentErrors).length) return { fieldErrors: consentErrors, values: raw };
  if (!mockPaymentsEnabled()) return { error: "Онлайн-оплата пока не подключена", values: raw };
  const byIp = await limitByIp("checkout");
  if (!byIp.ok) return { error: tooManyMessage(byIp.retryAfter), values: raw };

  const [cart, city] = await Promise.all([getCart(), getCity()]);
  if (!cart.items.length) return { error: "Корзина пуста", values: raw };
  const info = deliveryInfo(city);

  let address: { city: string; street: string; apartment?: string | null; comment?: string | null };
  if (d.delivery === "PICKUP") {
    address = { city, street: "Пункт выдачи TechStore" };
  } else if (d.addressId && d.addressId !== "new") {
    const saved = await db.query.addresses.findFirst({
      where: and(eq(schema.addresses.id, d.addressId), eq(schema.addresses.userId, user.id)),
    });
    if (!saved) return { error: "Адрес не найден", values: raw };
    address = { city: saved.city, street: saved.street, apartment: saved.apartment, comment: saved.comment };
  } else {
    address = { city, street: d.street!, apartment: d.apartment || null, comment: d.addressComment || null };
  }

  let payUrl: string;
  let orderId: string;
  try {
    let order: { id: string };
    ({ payUrl, order } = await placeOrder({
      userId: user.id,
      lines: cart.items.map((i) => ({ productId: i.id, qty: i.qty })),
      contactName: d.name,
      contactPhone: d.phone,
      deliveryMethod: d.delivery,
      deliveryPrice: d.delivery === "PICKUP" ? 0 : info.courierPrice,
      address,
      comment: d.comment,
    }));
    orderId = order.id;
  } catch (e) {
    if (e instanceof OrderError) return { error: e.message, values: raw };
    throw e;
  }
  const consents: ConsentEntry[] = [];
  if (needsConsent) consents.push({ kind: "PERSONAL_DATA", granted: true, orderId });
  if (teen) consents.push({ kind: "PARENTAL", granted: true, orderId });
  if (consents.length) {
    await recordConsents(user.id, "checkout", consents);
    if (needsConsent) await db.update(schema.users).set({ consentVersion: CONSENT_VERSION }).where(eq(schema.users.id, user.id));
  }
  revalidatePath("/", "layout"); // корзина очищена — обновим счётчик в шапке
  redirect(payUrl);
}
