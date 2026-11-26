/*
  Ответы, которым помощника научили в админке (/admin/assistant).
  У ответа несколько фраз-примеров; вопрос сравнивается с ними по основам слов с поправкой на опечатки.
*/
import "server-only";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { distance, keyStems, normalize } from "./text";

export type FaqRow = { id: string; phrases: string; answer: string; linkLabel: string | null; linkHref: string | null };
type Prepared = FaqRow & { variants: { text: string; stems: string[] }[] };

const store = globalThis as { __assistantFaq?: { at: number; rows: Prepared[] } };

/** Сбросить кэш после правки в админке — следующий вопрос увидит новые ответы */
export function bustFaqCache() {
  store.__assistantFaq = undefined;
}

async function load() {
  const cached = store.__assistantFaq;
  if (cached && Date.now() - cached.at < 30_000) return cached.rows;
  const rows = await db
    .select({
      id: schema.assistantFaq.id,
      phrases: schema.assistantFaq.phrases,
      answer: schema.assistantFaq.answer,
      linkLabel: schema.assistantFaq.linkLabel,
      linkHref: schema.assistantFaq.linkHref,
    })
    .from(schema.assistantFaq)
    .where(eq(schema.assistantFaq.active, true));
  const prepared = rows.map((r) => ({
    ...r,
    variants: r.phrases
      .split(/\r?\n/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => ({ text: normalize(p), stems: keyStems(p) })),
  }));
  store.__assistantFaq = { at: Date.now(), rows: prepared };
  return prepared;
}

const close = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && distance(a, b, 1) <= 1);

/** Насколько вопрос похож на фразу: 1 — совпадает, 0 — ничего общего */
export function similarity(question: string, phraseStems: string[], questionStems = keyStems(question)) {
  if (!phraseStems.length || !questionStems.length) return 0;
  const hit = phraseStems.filter((p) => questionStems.some((q) => close(p, q))).length;
  const coverage = hit / phraseStems.length;
  const precision = hit / questionStems.length;
  return 0.65 * coverage + 0.35 * precision;
}

export async function matchFaq(question: string) {
  const rows = await load();
  const text = normalize(question);
  const qStems = keyStems(question);
  let best: { row: FaqRow; score: number } | null = null;
  for (const row of rows) {
    for (const v of row.variants) {
      const score = v.text === text ? 1 : similarity(text, v.stems, qStems);
      if (!best || score > best.score) best = { row, score };
    }
  }
  return best;
}
