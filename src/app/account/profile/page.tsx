import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { Download } from "lucide-react";
import { db, schema } from "@/db";
import { requireUser } from "@/lib/auth";
import { formatPhone } from "@/lib/validation";
import { Card } from "@/components/ui";
import { DeleteAccountForm, MarketingForm, PasswordForm, ProfileForm, SessionsForm } from "../forms";
import { hasCurrentConsent } from "@/lib/consents";
import { msk } from "@/lib/datetime";
import { buttonVariants } from "@/components/ui/button-variants";
import { PanelSkeleton } from "../skeleton";
import { AvatarForm } from "../avatar-form";

export const metadata: Metadata = { title: "Профиль" };

export default function ProfilePage() {
  return (
    <Suspense fallback={<PanelSkeleton />}>
      <Profile />
    </Suspense>
  );
}

async function Profile() {
  const user = await requireUser("/account/profile");
  const [row, [pdConsent]] = await Promise.all([
    db.query.users.findFirst({
      where: eq(schema.users.id, user.id),
      columns: { phone: true, marketingOptIn: true, consentVersion: true },
    }),
    db
      .select({ at: schema.consents.createdAt, version: schema.consents.version })
      .from(schema.consents)
      .where(and(eq(schema.consents.userId, user.id), eq(schema.consents.kind, "PERSONAL_DATA"), eq(schema.consents.granted, true)))
      .orderBy(desc(schema.consents.createdAt))
      .limit(1),
  ]);
  return (
    <div className="flex flex-col gap-6">
      <Card>
        <h2 className="text-lg font-bold">Фото профиля</h2>
        <p className="mt-1 text-sm text-muted">Видно в шапке сайта и рядом с вашими отзывами.</p>
        <div className="mt-5">
          <AvatarForm name={user.name} src={user.avatarUrl} />
        </div>
      </Card>
      <Card>
        <h2 className="text-lg font-bold">Личные данные</h2>
        <p className="mt-1 text-sm text-muted">Email для входа: {user.email}</p>
        <div className="mt-5 max-w-md">
          <ProfileForm name={user.name} phone={formatPhone(row?.phone)} />
        </div>
      </Card>
      <Card>
        <h2 className="text-lg font-bold">Смена пароля</h2>
        <p className="mt-1 text-sm text-muted">Минимум 8 символов, буквы и цифры.</p>
        <div className="mt-5 max-w-md">
          <PasswordForm />
        </div>
      </Card>
      <Card>
        <h2 className="text-lg font-bold">Сеансы</h2>
        <p className="mt-1 text-sm text-muted">
          Забыли выйти на чужом компьютере или потеряли телефон? Закроем все сеансы, кроме этого.
        </p>
        <div className="mt-5">
          <SessionsForm />
        </div>
      </Card>
      <Card>
        <h2 className="text-lg font-bold">Согласия и рассылка</h2>
        <p className="mt-1 text-sm text-muted">
          {pdConsent
            ? `Согласие на обработку данных: дано ${msk(pdConsent.at)}, редакция от ${pdConsent.version}.`
            : "Согласие на обработку данных ещё не записано — попросим его при оформлении заказа."}
          {pdConsent && !hasCurrentConsent(row?.consentVersion) ? " Документ с тех пор обновился — попросим согласие заново при оформлении заказа." : ""}{" "}
          <Link href="/legal/privacy" className="text-lilac underline-offset-2 hover:underline">Политика</Link>
        </p>
        <div className="mt-5">
          <MarketingForm subscribed={Boolean(row?.marketingOptIn)} />
        </div>
      </Card>
      <Card>
        <h2 className="text-lg font-bold">Мои данные</h2>
        <p className="mt-1 text-sm text-muted">
          Всё, что о вас хранится: профиль, адреса, заказы, отзывы, обращения, согласия и журнал входов — одним файлом JSON.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <a href="/account/export" download className={buttonVariants({ variant: "outline", className: "font-semibold" })}>
            <Download aria-hidden /> Скачать мои данные
          </a>
        </div>
        {user.role === "CUSTOMER" ? (
          <div className="mt-6 border-t border-border pt-5">
            <h3 className="font-semibold">Удаление аккаунта</h3>
            <p className="mt-1 text-sm text-muted">
              Отзывает согласие на обработку данных. Что удалится и что останется —{" "}
              <Link href="/legal/privacy#delete" className="text-lilac underline-offset-2 hover:underline">в разделе 9 Политики</Link>.
            </p>
            <div className="mt-4">
              <DeleteAccountForm />
            </div>
          </div>
        ) : null}
      </Card>
    </div>
  );
}
