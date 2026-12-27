import { isRecord, isText } from '../shared/guards';

export interface Question {
  text: string;
  options: string[];
}

const MAX_OPTIONS = 8;
const MAX_TEXT = 200;
const MAX_OPTION = 60;
export const EXAMPLE = '/выбор Куда идём? @ *Налево *Направо';

/** Вопрос, который могла отправить команда: в чате такое же сообщение напишет и чужой код. */
export function readQuestion(value: unknown): Question | null {
  if (!isRecord(value)) return null;
  const { text, options } = value;
  if (!isText(text, MAX_TEXT) || !Array.isArray(options)) return null;
  if (options.length < 2 || options.length > MAX_OPTIONS) return null;
  return options.every((it) => isText(it, MAX_OPTION)) ? { text, options } : null;
}

/** Чего ещё не хватает в набранном вопросе. */
export function findMissing(input: string): string {
  if (!input) return 'Вопрос @ *Вариант *Вариант';
  const [, options] = /^[^@]*@([\s\S]*)$/.exec(input) ?? [];
  if (options === undefined) return '@ *Вариант *Вариант';
  const count = options.split(/(?:^|\s)\*/).length - 1;
  return ['*Вариант *Вариант', '*Вариант'][count] ?? '';
}

/**
 * Разбирает «Куда идём? @ *Налево *Направо»: вопрос — всё до первой собаки, каждый
 * вариант после неё начинается со звёздочки. Без собаки остаются «Да» и «Нет».
 * Возвращает текст ошибки, если разобрать нельзя.
 */
export function parseQuestion(input: string): Question | string {
  const line = input.replace(/\s+/g, ' ').trim();
  const at = line.indexOf('@');
  const text = (at < 0 ? line : line.slice(0, at)).trim();
  if (!/[^\s?]/.test(text)) return `Напишите вопрос и варианты: ${EXAMPLE}`;
  if (text.length > MAX_TEXT) return `Вопрос длиннее ${MAX_TEXT} символов`;
  if (at < 0) return { text, options: ['Да', 'Нет'] };

  // Звёздочка внутри слова, как в «5*5», вариант не начинает.
  const [before = '', ...parts] = line.slice(at + 1).split(/(?:^|\s)\*/);
  const options = parts.map((it) => it.trim()).filter(Boolean);
  if (before.trim()) return `Каждый вариант начинайте со звёздочки: ${EXAMPLE}`;
  if (options.length < 2) return `Нужны хотя бы два варианта, каждый со звёздочкой: ${EXAMPLE}`;
  if (options.length > MAX_OPTIONS) return `Вариантов больше ${MAX_OPTIONS}`;
  if (new Set(options.map((it) => it.toLowerCase())).size < options.length) {
    return 'Варианты повторяются';
  }
  if (options.some((it) => it.length > MAX_OPTION)) return `Вариант длиннее ${MAX_OPTION} символов`;
  return { text, options };
}
