"use server";

import { z } from "zod";
import { db, schema } from "@/db";
import { answer } from "@/lib/assistant";
import { scrub } from "@/lib/assistant/text";
import { NEEDS, SORTS, type AssistantContext, type AssistantReply } from "@/lib/assistant/types";
import { limitByIp } from "@/lib/rate-limit";

/* Контекст приходит из браузера — принимаем только ожидаемые поля и разумные размеры */
const slug = z.string().max(120);
const contextSchema = z
  .object({
    category: slug.optional(),
    brands: z.array(z.string().max(40)).max(10).optional(),
    exclude: z.array(z.string().max(40)).max(10).optional(),
    min: z.number().int().positive().max(100_000_000).optional(),
    max: z.number().int().positive().max(100_000_000).optional(),
    needs: z.array(z.enum(NEEDS)).max(10).optional(),
    minStorage: z.number().int().positive().max(100_000).optional(),
    minRam: z.number().int().positive().max(1024).optional(),
    sort: z.enum(SORTS).optional(),
    offset: z.number().int().min(0).max(200).optional(),
    shown: z.array(slug).max(5).optional(),
    product: slug.optional(),
  })
  .strip();

async function logFeedback(kind: "UP" | "DOWN" | "UNANSWERED", question: string, answerText: string | null, intent: string | null) {
  try {
    await db.insert(schema.assistantFeedback).values({
      kind,
      question: scrub(question),
      answer: answerText ? scrub(answerText).slice(0, 1000) : null,
      intent: intent?.slice(0, 80) ?? null,
    });
  } catch (e) {
    // оценка — не повод показывать человеку ошибку
    console.error("[assistant] feedback", e);
  }
}

export async function askAssistant(message: string, context?: unknown): Promise<AssistantReply> {
  const text = String(message ?? "").slice(0, 500);
  // каждый вопрос — чтение каталога; без лимита это удобная кнопка для нагрузки
  if (!(await limitByIp("assistant")).ok) {
    return { text: "Вы задаёте вопросы слишком часто — подождите минуту, и продолжим.", intent: "rate-limit", answered: true };
  }
  const ctx = contextSchema.safeParse(context ?? {});
  try {
    const reply = await answer(text, ctx.success ? (ctx.data as AssistantContext) : undefined);
    // вопрос без ответа — в админку, чтобы научить помощника (без имени, почты и IP)
    if (!reply.answered) await logFeedback("UNANSWERED", text, reply.text, reply.intent);
    return reply;
  } catch (e) {
    console.error("[assistant]", e);
    return {
      text: "Что-то пошло не так, попробуйте ещё раз чуть позже.",
      links: [{ label: "Написать в поддержку", href: "/support" }],
      intent: "error",
      answered: true,
    };
  }
}

const rateSchema = z.object({
  kind: z.enum(["UP", "DOWN"]),
  question: z.string().trim().min(1).max(500),
  answer: z.string().max(2000),
  intent: z.string().max(80).optional(),
});

/** 👍 «Полезно» или 👎 «Не то» под ответом. Анонимно: сохраняем только вопрос и ответ */
export async function rateAnswer(input: z.input<typeof rateSchema>) {
  const parsed = rateSchema.safeParse(input);
  if (!parsed.success) return { ok: false };
  if (!(await limitByIp("assistantFeedback")).ok) return { ok: false };
  await logFeedback(parsed.data.kind, parsed.data.question, parsed.data.answer, parsed.data.intent ?? null);
  return { ok: true };
}
