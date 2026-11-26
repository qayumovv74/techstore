/**
 * Выполняется один раз при старте сервера. В продакшене проверяем секреты из .env:
 * лучше не запуститься и сразу сказать, чего не хватает, чем работать с пустым ключом.
 * Заодно — то, что обещают юридические тексты: реквизиты продавца и почта без иностранных сервисов.
 */

/**
 * Иностранные почтовые сервисы. Письма с почтой, именем и заказом покупателя через них — трансграничная передача
 * персональных данных, а Политика (раздел 5) обещает, что её нет.
 */
const FOREIGN_SMTP = [
  /(^|\.)(gmail|googlemail|google)\.com$/,
  /outlook|office365|hotmail|(^|\.)live\.com$/,
  /yahoo|icloud\.com$|(^|\.)me\.com$|(^|\.)mac\.com$/,
  /sendgrid|mailgun|amazonaws\.com$|mailjet|sparkpost|postmarkapp|sendinblue|brevo|mandrillapp|mailchimp|zoho|proton|(^|\.)gmx\./,
];

export async function register() {
  if (process.env.NODE_ENV !== "production" || process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const problems: string[] = [];
  const secret = (name: string, min = 32) => {
    const value = process.env[name];
    if (!value || value.length < min) problems.push(`${name}: не задан или короче ${min} символов`);
    else if (/change-me/i.test(value)) problems.push(`${name}: остался пример из .env.example`);
  };

  secret("SESSION_SECRET");
  secret("PASSWORD_PEPPER");
  secret("CRON_SECRET");
  if (process.env.DEMO_STORE === "1") secret("PAYMENT_WEBHOOK_SECRET");
  if (!process.env.DATABASE_URL) problems.push("DATABASE_URL: не задан");
  // без почты не придёт ссылка подтверждения — а без неё нельзя оформить заказ
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
    problems.push("SMTP_HOST / SMTP_USER / SMTP_PASS: почта не настроена, письма не будут уходить");
  }
  if (!process.env.APP_URL) problems.push("APP_URL: не задан");
  else if (!process.env.APP_URL.startsWith("https://")) {
    // cookie сессии в продакшене только для https — по http вход работать не будет
    console.warn("[config] APP_URL без https:// — вход на сайт работает только по https");
  }

  // Реквизиты продавца из SELLER_* (src/lib/seller.ts). Демо-режим ничего не продаёт — там только предупреждение
  const { getSeller } = await import("./lib/seller");
  const seller = getSeller();
  if (process.env.DEMO_STORE !== "1") {
    if (!seller.ready) problems.push("SELLER_*: реквизиты продавца не заполнены, а без них продавать нельзя (ст. 26.1 Закона «О защите прав потребителей»)");
    if (seller.kind === "npd") {
      problems.push("SELLER_KIND=npd: самозанятый не может перепродавать товары других производителей (ст. 4 закона № 422-ФЗ) — для продаж нужен ИП или ООО");
    }
  } else if (!seller.ready) {
    console.warn("[config] Реквизиты продавца (SELLER_*) не заполнены — в футере и документах видны заглушки");
  }

  const smtpHost = (process.env.SMTP_HOST ?? "").trim().toLowerCase();
  if (smtpHost && FOREIGN_SMTP.some((re) => re.test(smtpHost))) {
    problems.push(
      `SMTP_HOST=${smtpHost}: иностранный почтовый сервис — данные покупателей уходили бы за рубеж. Нужен российский SMTP (smtp.yandex.ru, smtp.mail.ru) или свой сервер`,
    );
  }
  if (Boolean(process.env.YANDEX_CLIENT_ID) !== Boolean(process.env.YANDEX_CLIENT_SECRET)) {
    console.warn("[config] YANDEX_CLIENT_ID и YANDEX_CLIENT_SECRET задаются вместе — сейчас вход через Яндекс ID не заработает");
  }

  if (problems.length) {
    throw new Error(`Сервер не запущен — проблемы с настройками:\n  ${problems.join("\n  ")}`);
  }
}
