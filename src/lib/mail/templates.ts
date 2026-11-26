import { formatPrice, statusLabel } from "@/lib/format";
import { getSeller, sellerTitle } from "@/lib/seller";
import { appUrl, type MailAttachment } from "./index";

// Письма собраны таблицами и inline-стилями — так их одинаково показывают Gmail, Яндекс и Outlook
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function layout(title: string, body: string, footer = "Письмо отправлено автоматически, отвечать на него не нужно.", footerHtml?: string) {
  return `<!doctype html><html lang="ru"><body style="margin:0;background:#f5f3fa;font-family:Arial,sans-serif;color:#02010a">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f5f3fa;padding:24px 0"><tr><td align="center">
<table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:16px;overflow:hidden">
<tr><td style="background:#02010a;padding:20px 28px;color:#ffffff;font-size:20px;font-weight:bold">TechStore</td></tr>
<tr><td style="padding:28px">
<h1 style="margin:0 0 16px;font-size:20px">${esc(title)}</h1>
${body}
</td></tr>
<tr><td style="padding:16px 28px;background:#efeaf8;color:#4b3f6b;font-size:12px">${footerHtml ?? esc(footer)}</td></tr>
</table></td></tr></table></body></html>`;
}

const button = (href: string, label: string) =>
  `<a href="${href}" style="display:inline-block;background:#6b4fa3;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:10px;font-weight:bold">${esc(label)}</a>`;

export function resetPasswordMail(name: string, link: string, minutes: number) {
  const subject = "Восстановление пароля";
  const html = layout(subject, `<p>${esc(name)}, кто-то запросил смену пароля для вашего аккаунта.</p>
<p>Ссылка действует ${minutes} минут:</p><p>${button(link, "Задать новый пароль")}</p>
<p style="color:#4b3f6b;font-size:13px">Если это были не вы — просто удалите письмо, пароль останется прежним.</p>`);
  const text = `${name}, чтобы задать новый пароль, откройте ссылку (действует ${minutes} минут): ${link}`;
  return { subject, html, text };
}

/** Код подтверждения при регистрации. Код — в теме письма, чтобы его было видно прямо в уведомлении */
export function signupCodeMail(name: string, code: string, minutes: number) {
  const subject = `${code} — код подтверждения TechStore`;
  const html = layout("Код подтверждения", `<p>${esc(name)}, чтобы закончить регистрацию, введите этот код на сайте:</p>
<p style="margin:20px 0;font-size:34px;font-weight:bold;letter-spacing:8px;font-family:Consolas,monospace">${esc(code)}</p>
<p>Код действует ${minutes} минут. Никому его не сообщайте — сотрудники магазина его не спрашивают.</p>
<p style="color:#4b3f6b;font-size:13px">Если вы не регистрировались в TechStore — просто удалите письмо: без кода аккаунт не появится.</p>`);
  const text = `${name}, код подтверждения TechStore: ${code}. Действует ${minutes} минут. Если вы не регистрировались — удалите письмо.`;
  return { subject, html, text };
}

export function verifyEmailMail(name: string, link: string, hours: number) {
  const subject = "Подтвердите почту";
  const html = layout(subject, `<p>${esc(name)}, спасибо за регистрацию в TechStore!</p>
<p>Подтвердите, что это ваш адрес — после этого можно оформлять заказы. Ссылка действует ${hours} часа:</p>
<p>${button(link, "Подтвердить почту")}</p>
<p style="color:#4b3f6b;font-size:13px">Если вы не регистрировались — просто удалите письмо.</p>`);
  const text = `${name}, подтвердите почту для TechStore (ссылка действует ${hours} часа): ${link}`;
  return { subject, html, text };
}

type MailOrder = {
  id: string;
  number: number;
  total: number;
  items: { name: string; qty: number; price: number }[];
};

function itemsTable(o: MailOrder) {
  const rows = o.items
    .map((i) => `<tr><td style="padding:6px 0">${esc(i.name)} × ${i.qty}</td><td align="right">${formatPrice(i.price * i.qty)}</td></tr>`)
    .join("");
  return `<table width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;border-top:1px solid #ddd5ee;border-bottom:1px solid #ddd5ee;margin:16px 0">${rows}
<tr><td style="padding:10px 0;font-weight:bold">Итого</td><td align="right" style="font-weight:bold">${formatPrice(o.total)}</td></tr></table>`;
}

export function orderCreatedMail(o: MailOrder) {
  const subject = `Заказ TS-${o.number} оформлен`;
  const link = `${appUrl()}/account/orders/${o.id}`;
  const html = layout(subject, `<p>Спасибо за заказ! Товары зарезервированы на 15 минут — оплатите заказ, чтобы мы начали сборку.</p>
${itemsTable(o)}<p>${button(link, "Перейти к заказу")}</p>`);
  return { subject, html, text: `Заказ TS-${o.number} на ${formatPrice(o.total)} оформлен. Оплатить: ${link}` };
}

/*
  Памятка о возврате (ст. 26.1 Закона «О защите прав потребителей»): порядок и сроки возврата.
  Без неё срок возврата исправного товара — не 7 дней, а 3 месяца. Идёт в теле письма и вложением
  в письмах об оплате, о передаче в доставку и о получении. Тексты — в духе страницы /legal/returns.
*/
function returnsMemoSections(): { title: string; items: string[] }[] {
  const s = getSeller();
  return [
    {
      title: "Исправный товар, который не подошёл",
      items: [
        "До получения от заказа можно отказаться в любой момент.",
        "После получения — в течение 7 дней. Если эту памятку вам не передали в письменной форме при доставке, срок — 3 месяца.",
        "Сохраните товарный вид и комплектность: без следов использования, плёнки и пломбы на месте. Чек не обязателен — подойдёт номер заказа.",
        "Нельзя вернуть исправный товар с индивидуальными свойствами, сделанный по вашему заказу (например, с гравировкой).",
        "Деньги вернём не позднее 10 дней со дня заявки, на ту же карту. Обратную пересылку исправного товара оплачиваете вы.",
      ],
    },
    {
      title: "Неисправный товар",
      items: [
        "В первые 15 дней после получения — возврат полной стоимости или замена на такой же товар, позже — бесплатный гарантийный ремонт.",
        "Проверку качества и пересылку неисправного товара оплачиваем мы.",
      ],
    },
    {
      title: "Как вернуть",
      items: [
        "Откройте заказ в личном кабинете и нажмите «Вернуть товар» или напишите нам.",
        `Отправьте товар курьерской службой или Почтой России на адрес: ${s.address}. Упакуйте надёжно: пока посылка в пути, риск повреждения на отправителе.`,
        `Продавец: ${sellerTitle(s)}, ИНН ${s.inn}. Почта: ${s.email}.`,
      ],
    },
  ];
}

function returnsMemoHtml() {
  const sections = returnsMemoSections()
    .map(
      (sec) => `<p style="margin:14px 0 6px;font-weight:bold">${esc(sec.title)}</p>
<ul style="margin:0;padding-left:20px">${sec.items.map((i) => `<li style="margin:4px 0">${esc(i)}</li>`).join("")}</ul>`,
    )
    .join("");
  return `<div style="margin-top:24px;padding:16px 18px;border:1px solid #ddd5ee;border-radius:12px;font-size:13px;line-height:1.5">
<p style="margin:0;font-size:15px;font-weight:bold">Памятка о возврате товара</p>${sections}
<p style="margin:14px 0 0">Подробно: <a href="${appUrl()}/legal/returns" style="color:#6b4fa3">${appUrl()}/legal/returns</a>. Памятка также во вложении.</p>
</div>`;
}

function returnsMemoText() {
  const lines = returnsMemoSections().flatMap((sec) => ["", sec.title.toUpperCase(), ...sec.items.map((i) => `• ${i}`)]);
  return ["ПАМЯТКА О ВОЗВРАТЕ ТОВАРА", ...lines, "", `Подробно: ${appUrl()}/legal/returns`].join("\n");
}

function returnsMemoAttachment(): MailAttachment {
  return { filename: "Памятка о возврате.txt", content: returnsMemoText(), contentType: "text/plain; charset=utf-8" };
}

export function orderPaidMail(o: MailOrder) {
  const subject = `Заказ TS-${o.number} оплачен`;
  const link = `${appUrl()}/account/orders/${o.id}`;
  const html = layout(subject, `<p>Оплата прошла. Начинаем собирать заказ — сообщим, когда передадим его курьеру.</p>
${itemsTable(o)}<p>${button(link, "Статус заказа")}</p>${returnsMemoHtml()}`);
  return {
    subject,
    html,
    text: `Заказ TS-${o.number} оплачен. Статус: ${link}\n\n${returnsMemoText()}`,
    attachments: [returnsMemoAttachment()],
  };
}

export function orderStatusMail(o: { id: string; number: number; status: keyof typeof statusLabel }) {
  const label = statusLabel[o.status];
  const subject = `Заказ TS-${o.number}: ${label.toLowerCase()}`;
  const link = `${appUrl()}/account/orders/${o.id}`;
  // с передачей в доставку и при получении памятка о возврате приходит ещё раз
  const memo = o.status === "SHIPPING" || o.status === "DELIVERED";
  const html = layout(subject, `<p>Новый статус заказа: <b>${esc(label)}</b>.</p><p>${button(link, "Открыть заказ")}</p>${memo ? returnsMemoHtml() : ""}`);
  return {
    subject,
    html,
    text: `Заказ TS-${o.number}: ${label}. ${link}${memo ? `\n\n${returnsMemoText()}` : ""}`,
    attachments: memo ? [returnsMemoAttachment()] : undefined,
  };
}

/** Деньги пришли, когда резерв уже снят и заказ отменён: платёж возвращается (обещано в соглашении, раздел 4) */
export function orderRefundedMail(o: MailOrder) {
  const subject = `Заказ TS-${o.number}: оплата вернётся на карту`;
  const html = layout(subject, `<p>Оплата пришла, когда резерв товара уже закончился, и заказ TS-${o.number} отменился.</p>
<p>Деньги — ${esc(formatPrice(o.total))} — вернутся на карту в течение 10 дней, обычно за 1–3 рабочих дня. Ничего делать не нужно.</p>
<p>${button(`${appUrl()}/catalog`, "Оформить заказ заново")}</p>`);
  return { subject, html, text: `Оплата заказа TS-${o.number} (${formatPrice(o.total)}) вернётся на карту в течение 10 дней: заказ отменился раньше, чем пришли деньги.` };
}

/** Модератор скрыл отзыв — пишем автору причину (пользовательское соглашение, раздел 7) */
export function reviewHiddenMail(name: string, product: string, slug: string, reason: string) {
  const subject = "Ваш отзыв скрыт";
  const link = `${appUrl()}/product/${slug}#reviews`;
  const html = layout(subject, `<p>${esc(name)}, мы скрыли ваш отзыв о товаре «${esc(product)}».</p>
<p>Причина: <b>${esc(reason)}</b>.</p>
<p>Отрицательная оценка причиной не бывает. Исправьте текст и отправьте отзыв снова — он опять станет виден всем.</p>
<p>${button(link, "Исправить отзыв")}</p>`);
  return { subject, html, text: `${name}, мы скрыли ваш отзыв о товаре «${product}». Причина: ${reason}. Исправить: ${link}` };
}

/**
 * Письмо с новостями и скидками. Внизу всегда ссылка «Отписаться» — в один клик, без входа в аккаунт.
 * Отправлять только через sendNewsletter (lib/mail/newsletter.ts): он проверяет согласие и ставит List-Unsubscribe.
 */
export function newsletterMail(title: string, bodyHtml: string, bodyText: string, unsubscribeLink: string) {
  const footerHtml = `Вы получили это письмо, потому что согласились на новости и скидки TechStore.
<a href="${unsubscribeLink}" style="color:#4b3f6b;font-weight:bold">Отписаться</a> — в один клик, без входа в аккаунт.`;
  const html = layout(title, bodyHtml, undefined, footerHtml);
  return { subject: title, html, text: `${bodyText}\n\nОтписаться: ${unsubscribeLink}` };
}

type MailTicket = { number: number; name: string; email: string; topic: string; orderNumber?: string | null; message: string; userId?: string | null };

/** Письмо команде о новом обращении. «Ответить» в почте сразу пишет клиенту (Reply-To). */
export function supportTeamMail(t: MailTicket) {
  const subject = `Обращение №${t.number} · ${t.topic} · ${t.name}`;
  const row = (k: string, v: string) =>
    `<tr><td style="padding:6px 12px 6px 0;color:#4b3f6b;white-space:nowrap;vertical-align:top">${esc(k)}</td><td style="padding:6px 0">${v}</td></tr>`;
  const html = layout(`Новое обращение №${t.number}`, `<table cellpadding="0" cellspacing="0" style="font-size:14px;margin-bottom:16px">
${row("Тема", esc(t.topic))}
${row("Клиент", `${esc(t.name)} · <a href="mailto:${esc(t.email)}">${esc(t.email)}</a>${t.userId ? " · есть аккаунт" : " · гость"}`)}
${t.orderNumber ? row("Заказ", `TS-${esc(t.orderNumber)}`) : ""}
</table>
<div style="white-space:pre-wrap;background:#f5f3fa;border-radius:12px;padding:16px;font-size:14px;line-height:1.5">${esc(t.message)}</div>
<p style="margin-top:20px">${button(`${appUrl()}/admin/support`, "Открыть в админке")}</p>
<p style="color:#4b3f6b;font-size:13px">Нажмите «Ответить» в почте — письмо уйдёт клиенту на ${esc(t.email)}.</p>`, "Уведомление с сайта TechStore. Ответ на это письмо получит клиент.");
  const text = `Обращение №${t.number}\nТема: ${t.topic}\nКлиент: ${t.name} <${t.email}>${t.orderNumber ? `\nЗаказ: TS-${t.orderNumber}` : ""}\n\n${t.message}`;
  return { subject, html, text };
}

/** Подтверждение клиенту, что обращение получено */
export function supportReceivedMail(t: MailTicket) {
  const subject = `Обращение №${t.number} принято`;
  const html = layout(subject, `<p>${esc(t.name)}, мы получили ваше сообщение и ответим на эту почту в течение рабочего дня (Пн–Вс 9:00–21:00).</p>
<p style="color:#4b3f6b;font-size:13px">Тема: ${esc(t.topic)}${t.orderNumber ? ` · заказ TS-${esc(t.orderNumber)}` : ""}</p>
<div style="white-space:pre-wrap;background:#f5f3fa;border-radius:12px;padding:16px;font-size:14px;line-height:1.5;color:#4b3f6b">${esc(t.message)}</div>`, "Чтобы дополнить обращение, просто ответьте на это письмо.");
  const text = `${t.name}, мы получили обращение №${t.number} и ответим на эту почту в течение рабочего дня.`;
  return { subject, html, text };
}
