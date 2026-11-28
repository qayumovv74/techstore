"use client";

import { useEffect, useId, useRef, useState } from "react";
import { LogIn } from "lucide-react";
import { signInWithYandexToken } from "@/app/(auth)/yandex-actions";
import type { YandexButtonConfig } from "@/lib/yandex";
import { cn } from "@/lib/cn";

/*
  Кнопка «Войти с Яндекс ID».
  Если ключи заданы — показываем официальную кнопку: её рисует скрипт Яндекса в своём окошке (iframe),
  по правилам Яндекса цвет, текст и знак не меняются. Мы выбираем только вариант и тему.
  Пока скрипт грузится или если он заблокирован — наша ссылка: вход через переход на сайт Яндекса.
*/

const SDK = "https://yastatic.net/s3/passport-sdk/autofill/v1/sdk-suggest-with-polyfills-latest.js";

type SuggestData = { access_token?: string };
type SuggestApi = {
  init: (
    oauth: { client_id: string; response_type: "token"; redirect_uri: string },
    tokenPageOrigin: string,
    params: Record<string, string | number>,
  ) => Promise<{ status: "ok" | "error"; handler?: () => Promise<SuggestData>; code?: string }>;
};

let sdkPromise: Promise<SuggestApi> | null = null;

function loadSdk() {
  sdkPromise ??= new Promise<SuggestApi>((resolve, reject) => {
    const w = window as unknown as { YaAuthSuggest?: SuggestApi };
    if (w.YaAuthSuggest) return resolve(w.YaAuthSuggest);
    const s = document.createElement("script");
    s.src = SDK;
    s.async = true;
    s.onload = () => (w.YaAuthSuggest ? resolve(w.YaAuthSuggest) : reject(new Error("YaAuthSuggest not found")));
    s.onerror = () => {
      sdkPromise = null;
      reject(new Error("Yandex SDK blocked"));
    };
    document.head.appendChild(s);
  });
  return sdkPromise;
}

type Listener = { onToken: (token: string | undefined) => void; onFail: () => void };

/*
  Яндекс разрешает только один вызов init за раз, а React в разработке запускает эффекты дважды.
  Поэтому кнопка создаётся один раз на контейнер, а компонент лишь подписывается на результат.
*/
const started = new Map<string, number>();
const listeners = new Map<string, Listener>();

function startButton(id: string, config: YandexButtonConfig, attempt: number) {
  if (started.get(id) === attempt) return;
  started.set(id, attempt);
  loadSdk()
    .then((sdk) =>
      sdk.init(
        { client_id: config.clientId, response_type: "token", redirect_uri: config.redirectUri },
        config.origin,
        { view: "button", parentId: id, buttonView: "main", buttonTheme: "dark", buttonSize: "m", buttonBorderRadius: 16 },
      ),
    )
    .then((res) => {
      if (res.status !== "ok" || !res.handler) throw new Error(res.code ?? "init error");
      return res.handler();
    })
    .then((data) => listeners.get(id)?.onToken(data?.access_token))
    .catch((e: unknown) => {
      // окно Яндекса закрыли или скрипт не загрузился — остаётся наша ссылка
      console.warn("[yandex id]", e);
      listeners.get(id)?.onFail();
    });
}

export function YandexIdButton({
  config,
  next,
  label,
  className,
}: {
  config: YandexButtonConfig | null;
  next?: string;
  label: string;
  className?: string;
}) {
  const id = `ya-id-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const box = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // официальная кнопка работает только на адресе, прописанном в приложении Яндекса (APP_URL)
    if (!config || window.location.origin !== config.origin) return;
    const container = box.current;
    const observer = new MutationObserver(() => {
      const frame = container?.querySelector("iframe");
      if (!frame) return;
      // подпись для экранных дикторов: сама кнопка внутри окошка Яндекса
      if (!frame.title) frame.title = label;
      setReady(true);
    });
    if (container) observer.observe(container, { childList: true, subtree: true });
    // кнопка могла появиться до подписки (React в разработке монтирует эффект дважды)
    queueMicrotask(() => {
      if (container?.querySelector("iframe")) setReady(true);
    });

    listeners.set(id, {
      onToken: async (token) => {
        setBusy(true);
        const result = await signInWithYandexToken(token, next);
        if ("redirect" in result) {
          window.location.assign(result.redirect);
          return;
        }
        setBusy(false);
        setError(result.error);
        setReady(false);
        container?.replaceChildren();
        setAttempt((n) => n + 1); // кнопка Яндекса одноразовая — показываем заново
      },
      onFail: () => {
        setReady(false);
        container?.replaceChildren();
      },
    });
    startButton(id, config, attempt);

    return () => {
      observer.disconnect();
      listeners.delete(id);
    };
  }, [config, id, next, attempt, label]);

  const href = next ? `/api/auth/yandex?next=${encodeURIComponent(next)}` : "/api/auth/yandex";

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <div className="relative">
        {/* сюда скрипт Яндекса вставляет свою кнопку */}
        <div
          id={id}
          ref={box}
          aria-busy={busy}
          className={cn("w-full [&_iframe]:block [&_iframe]:w-full", ready ? "relative" : "pointer-events-none absolute inset-0 opacity-0")}
        />
        {!ready ? (
          <a
            href={href}
            className="flex h-12 w-full items-center justify-center gap-3 rounded-2xl border border-border bg-text/5 text-sm font-medium transition-colors hover:border-violet/60 hover:bg-violet/10"
          >
            <LogIn className="size-5" aria-hidden />
            {label}
          </a>
        ) : null}
        {busy ? (
          <p role="status" className="absolute inset-0 grid place-items-center rounded-2xl bg-ink/80 text-sm">
            Входим через Яндекс ID…
          </p>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
