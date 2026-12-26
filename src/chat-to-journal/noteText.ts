import type { ChatMessage } from '../shared/vttg';

const BLOCKS = 'p, div, li, blockquote, h1, h2, h3, h4, h5, h6, tr, pre';

/** Переводит разметку чата в обычный текст, сохраняя переносы строк. */
export function toPlainText(html: string): string {
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  body.querySelectorAll('script, style').forEach((element) => element.remove());
  // Пометка языка из чата (см. tongues/speech.ts) иначе слилась бы с речью.
  body.querySelectorAll('em > em:only-child > em:only-child').forEach((mark) => mark.replaceWith(`(${mark.textContent})`));
  body.querySelectorAll('br').forEach((element) => element.replaceWith('\n'));
  body.querySelectorAll(BLOCKS).forEach((element) => element.append('\n'));
  return body.textContent
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** Чужой текст в Markdown остаётся текстом: ни заголовков, ни вставок, ни HTML. */
const escapeMarkdown = (text: string): string =>
  text
    .replace(/[\\`*_{}[\]<>#|~]/g, '\\$&')
    // Списки и подчёркивания заголовков в начале строки.
    .replace(/^(\d*)([-+=.)])/gm, '$1\\$2');

const pad = (value: number): string => String(value).padStart(2, '0');

/** Название страницы: день, когда сообщение написали. */
export function toPageTitle({ timestamp = Date.now() }: ChatMessage): string {
  const date = new Date(timestamp);
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;
}

/** Строка журнала: кто, когда и что написал. */
export function toNoteLine(message: ChatMessage): string {
  const date = new Date(message.timestamp ?? Date.now());
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const author = escapeMarkdown(message.authorName ?? 'Неизвестный');
  // Два пробела в конце строки — перенос внутри абзаца.
  const text = escapeMarkdown(toPlainText(message.content)).replace(/\n/g, '  \n');
  return `**${author}**, ${time}: ${text}`;
}
