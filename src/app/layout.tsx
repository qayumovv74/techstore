import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import "@fontsource-variable/jetbrains-mono";
import "./globals.css";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { MobileTabbar } from "@/components/mobile-tabbar";
import { SilkBackground } from "@/components/ui/silk-background";
import { Assistant } from "@/components/assistant";
import { DemoBanner } from "@/components/demo-banner";
import { CookieBanner } from "@/components/cookie-banner";

export const metadata: Metadata = {
  title: { default: "TechStore — техника с доставкой по Москве", template: "%s · TechStore" },
  description: "Смартфоны, ноутбуки, аудио и гаджеты с официальной гарантией.",
};

export const viewport: Viewport = {
  themeColor: "#02010a",
  colorScheme: "dark",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ru" className="dark h-full antialiased">
      <body className="flex min-h-full flex-col pb-24 md:pb-0">
        {/* первая клавиша Tab: сразу к содержимому, минуя шапку и меню */}
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-xl focus:bg-lilac focus:px-4 focus:py-2 focus:font-semibold focus:text-ink"
        >
          Перейти к содержимому
        </a>
        <SilkBackground />
        <Suspense fallback={null}>
          <DemoBanner />
        </Suspense>
        <Suspense fallback={null}>
          <CookieBanner />
        </Suspense>
        <SiteHeader />
        <div id="main-content" tabIndex={-1} className="outline-none" />
        <Suspense>{children}</Suspense>
        <Suspense fallback={null}>
          <SiteFooter />
        </Suspense>
        <MobileTabbar />
        <Assistant />
      </body>
    </html>
  );
}
