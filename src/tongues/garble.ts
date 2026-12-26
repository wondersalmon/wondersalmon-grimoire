/** Руны есть в шрифтах Windows, macOS, Android и iOS. */
const RUNES = [...'ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃᛇᛈᛊᛒᛖᛗᛚᛜᛞᚣᚸᛄᛝᛢᛤᛥ'];
/** У каждого языка свой алфавит: столько рун он выбирает из общих. */
const ALPHABET_SIZE = 14;
/** Предел запасного текста у VTTG — 10 000 символов. */
const MAX_LENGTH = 9000;

function hash(text: string): number {
  let value = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    value = Math.imul(value ^ text.charCodeAt(index), 16777619);
  }
  return value >>> 0;
}

/** Псевдослучайные числа (mulberry32): одинаковое зерно даёт одинаковый ряд. */
function createRandom(seed: number): (limit: number) => number {
  let state = seed;
  return (limit) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) % limit;
  };
}

function pick(from: readonly string[], count: number, random: (limit: number) => number) {
  const left = [...from];
  return Array.from({ length: count }, () => left.splice(random(left.length), 1)[0]!);
}

function readText(html: string): string {
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  body.querySelectorAll('br, p, div, li').forEach((element) => element.append(' '));
  return body.textContent;
}

/**
 * Превращает речь в руны: слова и эмодзи той же длины, знаки препинания на месте.
 * Одно и то же слово на одном языке пишется одинаково.
 */
export function garble(html: string, languageId: string): string {
  const alphabet = pick(RUNES, ALPHABET_SIZE, createRandom(hash(languageId)));

  const speech = readText(html)
    .slice(0, MAX_LENGTH)
    .replace(/[\p{L}\p{N}\p{M}\p{S}\u200d]+/gu, (word) => {
      const random = createRandom(hash(`${languageId}/${word.toLowerCase()}`));
      return Array.from(word, () => alphabet[random(alphabet.length)]!).join('');
    })
    .replace(/&/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return speech || '…';
}
