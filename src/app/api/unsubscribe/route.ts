/**
 * Отписка от новостей по ссылке из письма — в один клик и без входа (38-ФЗ «О рекламе», ст. 18).
 *  GET  — человек нажал «Отписаться» в письме: отписываем и показываем страницу «Готово».
 *  POST — кнопка «Отписаться» почтовой программы (заголовок List-Unsubscribe-Post, RFC 8058).
 * Ссылка подписана (lib/unsubscribe.ts), поэтому отписать чужой адрес нельзя.
 */
import { and, eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { db, schema } from "@/db";
import { isValidUnsubscribeToken } from "@/lib/unsubscribe";
import { recordConsents } from "@/lib/consents";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function unsubscribe(req: NextRequest) {
  const userId = req.nextUrl.searchParams.get("u") ?? "";
  const token = req.nextUrl.searchParams.get("t") ?? "";
  if (!UUID.test(userId) || !isValidUnsubscribeToken(userId, token)) return false;

  const [changed] = await db
    .update(schema.users)
    .set({ marketingOptIn: false })
    .where(and(eq(schema.users.id, userId), eq(schema.users.marketingOptIn, true)))
    .returning({ id: schema.users.id });
  if (changed) await recordConsents(userId, "unsubscribe", [{ kind: "MARKETING", granted: false }]);
  return true; // уже был отписан — тоже успех
}

export async function GET(req: NextRequest) {
  const ok = await unsubscribe(req);
  return NextResponse.redirect(new URL(ok ? "/unsubscribed" : "/unsubscribed?error=1", req.url), 303);
}

export async function POST(req: NextRequest) {
  const ok = await unsubscribe(req);
  return new Response(ok ? "Вы отписались" : "Ссылка недействительна", { status: ok ? 200 : 400 });
}
