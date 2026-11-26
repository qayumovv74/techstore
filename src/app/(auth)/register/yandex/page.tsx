import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { readPendingSignup, SIGNUP_COOKIE } from "@/lib/signup-token";
import { YandexSignupForm } from "./yandex-signup-form";

export const metadata: Metadata = { title: "Регистрация через Яндекс ID", robots: { index: false } };

export default function YandexSignupPage() {
  return (
    <Suspense fallback={<div className="h-96 animate-pulse rounded-3xl bg-surface-2/50" />}>
      <Pending />
    </Suspense>
  );
}

async function Pending() {
  const pending = await readPendingSignup((await cookies()).get(SIGNUP_COOKIE)?.value);
  // cookie нет или истекла (30 минут) — начинаем вход заново
  if (!pending) redirect("/login?oauth=state");
  return <YandexSignupForm name={pending.name} email={pending.email} />;
}
