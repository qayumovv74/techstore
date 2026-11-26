import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { CODE_TTL_MINUTES, devCodeFor, getPendingSignup, PENDING_COOKIE, resendWaitSeconds } from "@/lib/signup-code";
import { CodeForm } from "./code-form";

export const metadata: Metadata = { title: "Код из письма", robots: { index: false } };

export default function ConfirmSignupPage() {
  return (
    <Suspense fallback={<div className="h-96 animate-pulse rounded-3xl bg-surface-2/50" />}>
      <Pending />
    </Suspense>
  );
}

async function Pending() {
  const pending = await getPendingSignup((await cookies()).get(PENDING_COOKIE)?.value);
  if (!pending) {
    return (
      <div className="animate-element flex flex-col gap-4">
        <h1 className="text-4xl font-light tracking-tighter">Заявка не найдена</h1>
        <p className="text-muted">
          Код действует {CODE_TTL_MINUTES} минут. Если время вышло или вы открыли страницу в другом браузере, заполните форму
          регистрации ещё раз — мы пришлём новый код.
        </p>
        <Link href="/register" className="font-semibold text-lilac hover:underline">
          К регистрации →
        </Link>
      </div>
    );
  }
  return (
    <CodeForm
      email={pending.email}
      minutes={CODE_TTL_MINUTES}
      resendIn={resendWaitSeconds(pending)}
      devCode={devCodeFor(pending.id)}
    />
  );
}
