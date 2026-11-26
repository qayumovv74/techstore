"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "./ui";
import { acceptNecessaryCookies, resetCookieChoice } from "@/app/cookie-actions";

/** Когда действие закончилось — обновляем страницу целиком: баннер стоит в общем макете */
function RefreshWhenDone() {
  const { pending } = useFormStatus();
  const router = useRouter();
  const wasPending = useRef(false);
  useEffect(() => {
    if (wasPending.current && !pending) router.refresh();
    wasPending.current = pending;
  }, [pending, router]);
  return null;
}

/**
 * Кнопка выбора в баннере и в настройках cookie. Это обычная форма с серверным действием,
 * поэтому работает и до загрузки скриптов; после загрузки страница ещё и обновляется без перезагрузки.
 */
export function CookieChoiceButton({
  choice,
  variant,
  size,
  className,
  children,
}: {
  choice: "accept" | "reset";
  variant?: "outline";
  size?: "sm";
  className?: string;
  children: ReactNode;
}) {
  return (
    <form action={choice === "accept" ? acceptNecessaryCookies : resetCookieChoice}>
      <Submit variant={variant} size={size} className={className}>
        {children}
      </Submit>
      <RefreshWhenDone />
    </form>
  );
}

function Submit({ variant, size, className, children }: { variant?: "outline"; size?: "sm"; className?: string; children: ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <Button variant={variant} size={size} loading={pending} className={className}>
      {children}
    </Button>
  );
}
