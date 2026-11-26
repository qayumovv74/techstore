import Link from "next/link";
import type { ReactNode } from "react";

/**
 * Галочка согласия. Никогда не стоит заранее: defaultChecked — только чтобы вернуть
 * выбор самого человека, если форма вернулась с ошибкой.
 */
export function ConsentCheck({
  name,
  defaultChecked,
  errors,
  children,
}: {
  name: string;
  defaultChecked?: boolean;
  errors?: string[];
  children: ReactNode;
}) {
  const errorId = `${name}-error`;
  return (
    <div className="flex flex-col gap-1">
      <label className="flex cursor-pointer items-start gap-3 text-sm leading-snug">
        <input
          type="checkbox"
          name={name}
          defaultChecked={defaultChecked}
          aria-invalid={errors?.length ? true : undefined}
          aria-describedby={errors?.length ? errorId : undefined}
          className="mt-0.5 size-4 shrink-0 accent-[#916bbf]"
        />
        <span className="text-text/90">{children}</span>
      </label>
      {errors?.length ? (
        <span id={errorId} className="pl-7 text-sm text-danger">
          {errors[0]}
        </span>
      ) : null}
    </div>
  );
}

/** Ссылка на документ в новой вкладке, чтобы не потерять заполненную форму */
export function DocLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} target="_blank" rel="noopener" className="font-semibold text-lilac underline-offset-2 hover:underline">
      {children}
      <span className="sr-only"> (откроется в новой вкладке)</span>
    </Link>
  );
}
