import Link from "next/link";
import { cookies } from "next/headers";
import { Cookie } from "lucide-react";
import { CONSENT_COOKIE } from "@/lib/cookie-consent";
import { CookieChoiceButton } from "./cookie-choice-button";

/**
 * Баннер о cookie. Стоит в потоке страницы над шапкой, а не поверх контента:
 * он ничего не закрывает собой, и фокус с клавиатуры не уходит под него.
 * После «Понятно» сервер ставит cookie ts_consent и страница перерисовывается без баннера.
 */
export async function CookieBanner() {
  if ((await cookies()).get(CONSENT_COOKIE)) return null;
  return (
    <section aria-label="Уведомление о cookie" className="relative z-40 border-b border-white/10 bg-surface-2/95 px-4 py-3 backdrop-blur-xl">
      <div className="mx-auto flex max-w-6xl flex-col gap-3 text-sm sm:flex-row sm:items-center">
        <Cookie className="hidden size-5 shrink-0 text-lilac sm:block" aria-hidden />
        <p className="flex-1 leading-snug text-text/90">
          Сайт использует только необходимые cookie: для входа, корзины и выбранного города. Аналитики и рекламы нет.{" "}
          <Link href="/legal/cookies" className="font-semibold text-lilac underline-offset-2 hover:underline">
            Подробнее о cookie
          </Link>
        </p>
        <CookieChoiceButton choice="accept" size="sm" className="w-full px-5 sm:w-auto">
          Понятно
        </CookieChoiceButton>
      </div>
    </section>
  );
}
