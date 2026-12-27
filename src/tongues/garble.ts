/** Руны есть в шрифтах Windows, macOS, Android и iOS. */
const RUNES = [...'ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃᛇᛈᛊᛒᛖᛗᛚᛜᛞᚣᚸᛄᛝᛢᛤᛥ'];
/** Предел запасного текста у VTTG — 10 000 символов, ещё нужно место для пометки языка. */
const MAX_LENGTH = 9000;
/** Короче не бывает, иначе «да» отличалось бы от «нет». */
const MIN_RUNES = 4;
const LONGEST_WORD = 9;

/** Целое от `from` до `to` включительно. */
const between = (from: number, to: number): number =>
  from + Math.floor(Math.random() * (to - from + 1));

const readText = (html: string): string =>
  new DOMParser().parseFromString(html, 'text/html').body.textContent.trim();

/**
 * Заменяет речь случайными рунами. От настоящего текста остаются только примерная длина
 * и вопрос или восклицание в конце: их слышно и на чужом языке. Одна и та же фраза каждый
 * раз выглядит по-новому, поэтому ни буквы, ни слова по рунам не восстановить.
 */
export function garble(html: string): string {
  const text = readText(html);
  const size = text.match(/[\p{L}\p{N}\p{Extended_Pictographic}]/gu)?.length ?? 0;
  if (size === 0) return '…';

  let left = Math.max(MIN_RUNES, Math.round(size * (0.7 + Math.random() * 0.6))) + between(0, 3);
  let speech = '';
  while (left > 0 && speech.length < MAX_LENGTH - LONGEST_WORD - 3) {
    if (speech) speech += Math.random() < 0.15 ? ', ' : ' ';
    const length = Math.min(left, between(1, LONGEST_WORD));
    for (let index = 0; index < length; index += 1) speech += RUNES[between(0, RUNES.length - 1)]!;
    left -= length;
  }
  const tone = /[!?]/.exec(text.slice(-1))?.[0];
  return speech + (tone ?? '.');
}
