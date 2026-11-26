/**
 * Отправка новостей и скидок. Единственный правильный путь для рекламных писем:
 *  - шлём только тем, кто сам поставил галочку (users.marketing_opt_in), и не удалённым аккаунтам;
 *  - внизу письма ссылка «Отписаться» в один клик, без входа;
 *  - заголовки List-Unsubscribe и List-Unsubscribe-Post (RFC 8058): почтовые программы показывают
 *    свою кнопку «Отписаться», и она тоже срабатывает сразу.
 * Письма о заказах — не реклама, их шлют как раньше, через sendMail.
 */
import "server-only";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { unsubscribeUrl } from "@/lib/unsubscribe";
import { appUrl, sendMail } from "./index";
import { newsletterMail } from "./templates";

export async function sendNewsletter(userId: string, title: string, bodyHtml: string, bodyText: string) {
  const user = await db.query.users.findFirst({
    where: eq(schema.users.id, userId),
    columns: { email: true, marketingOptIn: true, deletedAt: true },
  });
  if (!user || !user.marketingOptIn || user.deletedAt) return { ok: false, skipped: true as const };

  const link = unsubscribeUrl(appUrl(), userId);
  const m = newsletterMail(title, bodyHtml, bodyText, link);
  return sendMail(user.email, m.subject, m.html, m.text, {
    headers: { "List-Unsubscribe": `<${link}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  });
}
