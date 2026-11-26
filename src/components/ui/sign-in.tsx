import type { ReactNode } from "react";
import { LogIn, RotateCcw, ShieldCheck, Truck, type LucideIcon } from "lucide-react";
import { Hero3D } from "./hero-3d";
import { cn } from "@/lib/cn";

/*
  Оформление страниц входа и регистрации по мотивам шаблона sign-in (21st.dev):
  слева форма, справа витрина. Вместо стокового фото — 3D-сцена, вместо выдуманных
  отзывов — карточки с настоящими условиями магазина.
*/

/**
 * Кнопка «Войти с Яндекс ID» — обычная ссылка: вход идёт через переходы на сайт Яндекса и обратно.
 * Логотип Яндекса не рисуем сами: если нужен фирменный вид, возьмите официальную кнопку из брендбука Яндекс ID.
 */
export function YandexButton({ next, label, className }: { next?: string; label: string; className?: string }) {
  const href = next ? `/api/auth/yandex?next=${encodeURIComponent(next)}` : "/api/auth/yandex";
  return (
    <a
      href={href}
      className={cn(
        "flex h-12 w-full items-center justify-center gap-3 rounded-2xl border border-border bg-text/5 text-sm font-medium transition-colors hover:border-violet/60 hover:bg-violet/10",
        className,
      )}
    >
      <LogIn className="size-5" aria-hidden />
      {label}
    </a>
  );
}

export function OrDivider({ className, children = "или" }: { className?: string; children?: ReactNode }) {
  return (
    <div className={cn("relative flex items-center justify-center", className)}>
      <span className="w-full border-t border-border" />
      <span className="absolute rounded-full bg-[#0a0920] px-4 text-sm text-muted">{children}</span>
    </div>
  );
}

type Perk = { icon: LucideIcon; title: string; text: string };

const PERKS: Perk[] = [
  { icon: Truck, title: "Доставка завтра", text: "Курьером по Москве, самовывоз — сегодня" },
  { icon: ShieldCheck, title: "Гарантия", text: "Чек и гарантийный талон к заказу" },
  { icon: RotateCcw, title: "Возврат 7 дней", text: "Исправную технику — без объяснения причин" },
];

function PerkCard({ perk, delay, className }: { perk: Perk; delay: string; className?: string }) {
  const Icon = perk.icon;
  return (
    <div className={cn("animate-testimonial flex min-w-0 flex-col gap-3 rounded-3xl border border-white/10 bg-ink/50 p-4 backdrop-blur-xl", delay, className)}>
      <span className="grid size-9 place-items-center rounded-xl bg-violet/20 text-lilac">
        <Icon className="size-[18px]" aria-hidden />
      </span>
      <div className="text-[13px] leading-snug">
        <p className="font-semibold">{perk.title}</p>
        <p className="mt-1 text-xs text-muted">{perk.text}</p>
      </div>
    </div>
  );
}

/**
 * Правая колонка: 3D-витрина и условия магазина (только на широких экранах).
 * Карточки — сетка внутри панели: сколько колонок помещается, столько карточек и видно.
 */
function AuthAside() {
  return (
    <section className="relative hidden flex-1 p-4 md:block" aria-hidden>
      <div className="animate-slide-right animate-delay-300 absolute inset-4 flex flex-col overflow-hidden rounded-3xl border border-white/10 bg-[radial-gradient(120%_80%_at_70%_20%,rgb(61_44_141/0.55),rgb(4_5_46/0.5)_55%,rgb(2_1_10/0.7))]">
        <Hero3D variant="auth" className="min-h-0 flex-1" />
        <div className="grid grid-cols-1 gap-3 p-5 lg:grid-cols-2 xl:grid-cols-3">
          <PerkCard perk={PERKS[0]} delay="animate-delay-1000" />
          <PerkCard perk={PERKS[1]} delay="animate-delay-1200" className="hidden lg:flex" />
          <PerkCard perk={PERKS[2]} delay="animate-delay-1400" className="hidden xl:flex" />
        </div>
      </div>
    </section>
  );
}

/** Каркас страницы: форма слева, витрина справа */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-[1400px] flex-1 flex-col md:min-h-[calc(100dvh-7rem)] md:flex-row">
      <section className="flex flex-1 items-center justify-center px-5 py-10 md:p-8">
        <div className="w-full max-w-md rounded-[2rem] border border-white/10 bg-ink/60 p-6 shadow-[0_30px_80px_-30px_rgb(0_0_0/0.9)] backdrop-blur-xl sm:p-8">{children}</div>
      </section>
      <AuthAside />
    </main>
  );
}
