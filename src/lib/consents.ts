/**
 * Журнал согласий (таблица consents). Каждое «дал» и «отозвал» — новая строка с редакцией документа,
 * временем, IP и браузером: так можно доказать, на что именно человек соглашался (ч. 3 ст. 9 152-ФЗ).
 * Текущее состояние для быстрых проверок лежит в users: consent_version и marketing_opt_in.
 */
import "server-only";
import { headers } from "next/headers";
import { db, schema } from "@/db";
import type { ConsentKind } from "@/db/schema";
import { CONSENT_VERSION } from "@/content/legal";
import { clientIp } from "./audit";

export type ConsentEntry = { kind: ConsentKind; granted: boolean; orderId?: string | null };

/** db или транзакция — согласие пишется в той же транзакции, что и сам аккаунт или заказ */
type Executor = Pick<typeof db, "insert">;

/**
 * source — где человек это сделал: register, yandex, checkout, support, profile, unsubscribe, account_deleted.
 * userId null — гость (например, обращение в поддержку без аккаунта).
 */
export async function recordConsents(userId: string | null, source: string, entries: ConsentEntry[], executor: Executor = db) {
  if (!entries.length) return;
  const h = await headers();
  const ip = clientIp(h);
  const userAgent = h.get("user-agent")?.slice(0, 300) ?? null;
  await executor.insert(schema.consents).values(
    entries.map((e) => ({
      userId,
      kind: e.kind,
      granted: e.granted,
      version: CONSENT_VERSION,
      source,
      orderId: e.orderId ?? null,
      ip,
      userAgent,
    })),
  );
}

/** Человек принял текущую редакцию согласия на обработку ПДн */
export const hasCurrentConsent = (version: string | null | undefined) => version === CONSENT_VERSION;
