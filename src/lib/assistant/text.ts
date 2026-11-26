/*
  Работа с текстом вопроса: нормализация, грубая «основа слова», исправление опечаток
  и раскладки (ytenbr → ноутбук). Чистые функции без базы — их легко проверить.
*/

/** Нижний регистр, ё → е, без лишней пунктуации и пробелов */
export function normalize(input: string) {
  return input
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[«»"“”„'`]/g, " ")
    .replace(/[^\p{L}\p{N}\s.,/+\-₽%]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Слова без пунктуации по краям */
export function words(text: string) {
  return text
    .split(/[\s,]+/)
    .map((w) => w.replace(/^[.\-/+]+|[.\-/+]+$/g, ""))
    .filter(Boolean);
}

const ENDINGS =
  /(иями|ями|ами|ого|его|ому|ему|ыми|ими|иях|ях|ах|ов|ев|ей|ий|ый|ой|ая|яя|ое|ее|ые|ие|ую|юю|ом|ем|ам|ям|ою|ею|ть|ти|а|я|о|е|ы|и|у|ю|ь|й)$/;

/** Грубая основа слова: «наушниками» → «наушник», «доставки» → «доставк» */
export function stem(word: string) {
  if (!/[а-я]/.test(word) || word.length <= 4) return word;
  const cut = word.replace(ENDINGS, "");
  return cut.length >= 3 ? cut : word;
}

const STOP = new Set(
  "а и в во на по с со к ко о об от до за из у я мы вы ты мне меня нам вам мой моя мое мои ваш ваша ваше ваши это этот эта эти тот та те то же ли бы не ни да нет как так что чтобы где когда какой какая какое какие сколько можно нужно надо есть был была были будет хочу хотел хотела нужен нужна подскажите подскажи скажите скажи пожалуйста пж плиз ну вот еще уже очень просто только тоже или либо для при про над под без через".split(
    " ",
  ),
);

export const isStopWord = (w: string) => STOP.has(w);

/** Значимые основы слов вопроса — для сравнения с фразами, которым научили помощника */
export function keyStems(text: string) {
  return [...new Set(words(normalize(text)).filter((w) => !STOP.has(w) && w.length > 1).map(stem))];
}

/* ─── раскладка ─── */

const EN = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`";
const RU = "йцукенгшщзхъфывапролджэячсмитьбюё";
const LAYOUT = new Map([...EN].map((c, i) => [c, RU[i]]));

/** Текст, набранный в английской раскладке вместо русской: «yfeiybrb» → «наушники» */
export function fromWrongLayout(text: string) {
  return [...text.toLowerCase()].map((c) => LAYOUT.get(c) ?? c).join("");
}

/* ─── опечатки ─── */

/** Расстояние Дамерау–Левенштейна с ранним выходом, если уже больше max */
export function distance(a: string, b: string, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length][b.length];
}

/**
 * Исправляет опечатки по словарю: «наушнеки» → «наушники», «самсунк» → «самсунг».
 * Слова, которые начинаются со словарного (другая форма слова), не трогаем.
 */
export function correctWords(text: string, vocab: readonly string[]) {
  const known = new Set(vocab);
  return words(text)
    .map((w) => {
      if (w.length < 4 || /\d/.test(w) || known.has(w) || STOP.has(w)) return w;
      if (vocab.some((v) => v.length >= 4 && (w.startsWith(v) || (v.startsWith(w) && w.length >= 5)))) return w;
      const max = w.length >= 8 ? 2 : 1;
      let best: string | null = null;
      let bestD = max + 1;
      for (const v of vocab) {
        if (Math.abs(v.length - w.length) > max) continue;
        const d = distance(w, v, max);
        if (d < bestD) {
          bestD = d;
          best = v;
        }
      }
      return best ?? w;
    })
    .join(" ");
}

/* ─── обезличивание ─── */

/**
 * Перед сохранением вопроса для обучения убираем то, по чему можно узнать человека:
 * почту, телефон, длинные номера (карта, паспорт) и имя после «меня зовут».
 */
export function scrub(text: string) {
  return text
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "***@***")
    .replace(/(?:\+7|(?<!\d)8)[\s(-]*\d{3}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}/g, "***")
    .replace(/(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g, "***")
    .replace(/\d{7,}/g, "***")
    .replace(/(меня зовут|зовут меня)\s+\p{L}+(\s+\p{L}+)?/giu, "$1 ***")
    .slice(0, 500);
}
