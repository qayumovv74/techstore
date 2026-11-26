import { CookieChoiceButton } from "@/components/cookie-choice-button";

/** Блок «Настройки cookie» на странице политики — сюда ведёт ссылка из футера */
export function CookieSettings({ choice }: { choice: string | null }) {
  return (
    <section id="settings" aria-labelledby="settings-title" className="scroll-mt-36 rounded-2xl border border-lilac/30 p-5">
      <h2 id="settings-title" className="text-lg font-bold sm:text-xl">
        Настройки cookie
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-text/90">
        {choice
          ? "Сейчас: только необходимые cookie. Ваш выбор сохранён."
          : "Вы ещё не нажали «Понятно» в баннере вверху страницы."}{" "}
        Необязательных cookie на сайте нет, поэтому включать или выключать нечего. Если мы добавим аналитику, здесь появится
        переключатель, и без вашего согласия она работать не будет.
      </p>
      <div className="mt-4">
        <CookieChoiceButton choice={choice ? "reset" : "accept"} variant="outline">
          {choice ? "Сбросить выбор" : "Понятно"}
        </CookieChoiceButton>
      </div>
    </section>
  );
}
