/**
 * Сроки хранения из Политики (раздел 2 и 9). По умолчанию только считает, что пора удалить, и ничего не трогает.
 *
 *   npm run data:retention              — отчёт: сколько строк вышло за сроки
 *   npm run data:retention -- --apply   — удалить то, что вышло за сроки
 *
 * На сервере то же внутри контейнера:
 *   docker compose -f docker-compose.prod.yml exec app node scripts/retention.mjs [--apply]
 *
 * Что удаляется с --apply:
 *   - журнал входов (auth_events) старше 6 месяцев;
 *   - использованные и просроченные ссылки «Забыли пароль?» и «Подтвердите почту» старше 30 дней;
 *   - закрытые обращения в поддержку, к которым не возвращались больше года;
 *   - выполненные и отменённые заказы удалённых аккаунтов, если с последнего изменения прошло больше 3 лет;
 *   - отметки о согласиях удалённых аккаунтов старше 3 лет;
 *   - заявки на регистрацию, по которым код из письма так и не ввели, старше суток;
 *   - оценки и вопросы без ответа из помощника в чате старше 6 месяцев.
 *
 * Аккаунты без входа больше 5 лет (там истекает согласие) скрипт только показывает: удалять ли их —
 * решение владельца магазина. Удалить такой аккаунт можно из админки или попросить человека сделать это в профиле.
 *
 * Обычный .mjs без TypeScript и drizzle — чтобы работал и в собранном образе.
 */
import pg from "pg";

const apply = process.argv.includes("--apply");

// Каждое правило: что считаем и как удаляем. Условия одинаковые — меняете одно, меняйте и другое.
const RULES = [
  {
    what: "Журнал входов старше 6 месяцев",
    where: `from auth_events where created_at < now() - interval '6 months'`,
  },
  {
    what: "Ссылки «Забыли пароль?» старше 30 дней",
    where: `from password_resets where expires_at < now() - interval '30 days'`,
  },
  {
    what: "Ссылки «Подтвердите почту» старше 30 дней",
    where: `from email_verifications where expires_at < now() - interval '30 days'`,
  },
  {
    what: "Закрытые обращения в поддержку старше 1 года",
    where: `from support_tickets where status = 'CLOSED' and updated_at < now() - interval '1 year'`,
  },
  {
    // order_items, payments и order_events удаляются каскадом; в отзывах ссылка на заказ обнуляется
    what: "Заказы удалённых аккаунтов старше 3 лет",
    where: `from orders where status in ('DELIVERED', 'CANCELLED') and updated_at < now() - interval '3 years'
      and user_id in (select id from users where deleted_at is not null)`,
  },
  {
    what: "Отметки о согласиях удалённых аккаунтов старше 3 лет",
    where: `from consents where created_at < now() - interval '3 years'
      and user_id in (select id from users where deleted_at is not null)`,
  },
  {
    what: "Заявки на регистрацию без введённого кода старше суток",
    where: `from pending_signups where expires_at < now() - interval '1 day'`,
  },
  {
    what: "Оценки и вопросы помощника старше 6 месяцев",
    where: `from assistant_feedback where created_at < now() - interval '6 months'`,
  },
];

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL не задан");
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    console.log(apply ? "Удаляю данные, у которых истёк срок хранения:\n" : "Отчёт (ничего не удаляется; удалить — с флагом --apply):\n");
    await db.query("begin");
    for (const rule of RULES) {
      const sql = apply ? `delete ${rule.where}` : `select count(*)::int as n ${rule.where}`;
      const res = await db.query(sql);
      const n = apply ? res.rowCount : res.rows[0].n;
      console.log(`  ${String(n).padStart(6)}  ${rule.what}`);
    }
    await db.query("commit");

    const { rows } = await db.query(`
      select count(*)::int as n from users u
      where u.deleted_at is null and u.role = 'CUSTOMER'
        and coalesce(u.last_login_at, u.created_at) < now() - interval '5 years'`);
    console.log(`\n  ${String(rows[0].n).padStart(6)}  Аккаунтов без входа больше 5 лет — согласие истекло, решите, удалять ли их (скрипт их не трогает)`);
  } catch (e) {
    await db.query("rollback").catch(() => {});
    throw e;
  } finally {
    await db.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
