"use server";

import { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, schema } from "@/db";
import { answer } from "@/lib/assistant";
import { bustFaqCache } from "@/lib/assistant/faq";
import { requireRole, STAFF_ROLES } from "@/lib/auth";
import type { ActionState } from "@/lib/validation";

const PATH = "/admin/assistant";

const faqSchema = z.object({
  id: z.uuid().optional(),
  phrases: z
    .string()
    .trim()
    .min(2, "Добавьте хотя бы одну фразу")
    .max(4000)
    .refine((v) => v.split(/\r?\n/).filter((l) => l.trim()).length <= 30, "Не больше 30 фраз")
    .refine((v) => v.split(/\r?\n/).every((l) => l.trim().length <= 200), "Каждая фраза — до 200 символов"),
  answer: z.string().trim().min(5, "Напишите ответ").max(1000, "Ответ — до 1000 символов"),
  linkLabel: z.string().trim().max(40, "Подпись ссылки — до 40 символов").optional(),
  // только ссылки на страницы магазина: помощник не уводит людей на чужие сайты
  linkHref: z
    .string()
    .trim()
    .max(200)
    .refine((v) => !v || (v.startsWith("/") && !v.startsWith("//") && !v.includes("\\")), "Ссылка должна начинаться с / — например /delivery")
    .optional(),
  active: z.boolean(),
  resolve: z.string().max(500).optional(),
});

const opt = (v: FormDataEntryValue | null) => (typeof v === "string" && v.trim() ? v : undefined);

/** Новый ответ или правка. resolve — вопрос из списка «Чему научить», который этим ответом закрыт */
export async function saveFaq(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireRole(STAFF_ROLES, PATH);
  const parsed = faqSchema.safeParse({
    id: opt(fd.get("id")),
    phrases: String(fd.get("phrases") ?? ""),
    answer: String(fd.get("answer") ?? ""),
    linkLabel: opt(fd.get("linkLabel")),
    linkHref: opt(fd.get("linkHref")),
    active: fd.get("active") === "on",
    resolve: opt(fd.get("resolve")),
  });
  if (!parsed.success) {
    // форма после ответа сбрасывается — возвращаем введённое, чтобы не набирать заново
    const values = Object.fromEntries(["phrases", "answer", "linkLabel", "linkHref"].map((k) => [k, String(fd.get(k) ?? "")]));
    return { fieldErrors: parsed.error.flatten().fieldErrors, values: { ...values, active: fd.get("active") === "on" ? "on" : "" } };
  }
  const { id, resolve, ...data } = parsed.data;
  const row = {
    phrases: data.phrases
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .join("\n"),
    answer: data.answer,
    linkLabel: data.linkHref ? (data.linkLabel ?? null) : null,
    linkHref: data.linkHref || null,
    active: data.active,
  };
  if (id) await db.update(schema.assistantFaq).set(row).where(eq(schema.assistantFaq.id, id));
  else await db.insert(schema.assistantFaq).values(row);
  if (resolve) {
    await db
      .update(schema.assistantFeedback)
      .set({ resolvedAt: new Date() })
      .where(and(eq(schema.assistantFeedback.question, resolve), isNull(schema.assistantFeedback.resolvedAt)));
  }
  bustFaqCache();
  revalidatePath(PATH);
  return { ok: true, message: id ? "Сохранено" : "Помощник выучил новый ответ", nonce: Date.now() };
}

export async function deleteFaq(fd: FormData) {
  await requireRole(STAFF_ROLES, PATH);
  const id = z.uuid().safeParse(fd.get("id"));
  if (!id.success) return;
  await db.delete(schema.assistantFaq).where(eq(schema.assistantFaq.id, id.data));
  bustFaqCache();
  revalidatePath(PATH);
}

/** «Разобрано»: вопрос больше не показывается в списке (запись остаётся до срока хранения) */
export async function resolveFeedback(fd: FormData) {
  await requireRole(STAFF_ROLES, PATH);
  const question = String(fd.get("question") ?? "").slice(0, 500);
  if (!question) return;
  await db
    .update(schema.assistantFeedback)
    .set({ resolvedAt: new Date() })
    .where(and(eq(schema.assistantFeedback.question, question), isNull(schema.assistantFeedback.resolvedAt)));
  revalidatePath(PATH);
}

export type TryState = { question?: string; text?: string; intent?: string; answered?: boolean; products?: string[]; links?: string[] };

/** «Проверить помощника»: что он ответит на вопрос прямо сейчас */
export async function tryAssistant(_prev: TryState, fd: FormData): Promise<TryState> {
  await requireRole(STAFF_ROLES, PATH);
  const question = String(fd.get("question") ?? "").trim().slice(0, 500);
  if (!question) return {};
  bustFaqCache();
  const r = await answer(question);
  return {
    question,
    text: r.text,
    intent: r.intent,
    answered: r.answered,
    products: r.products?.map((p) => `${p.brand} ${p.name} — ${p.price}`),
    links: r.links?.map((l) => `${l.label} → ${l.href}`),
  };
}
