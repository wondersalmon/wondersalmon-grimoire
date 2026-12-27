/**
 * Поле чата в разметке VTTG. Модулям её не обещают, поэтому ищем только здесь: изменится
 * она — чинить одно место. Не нашлось — `null`, и функции обходятся без поля.
 */
const FIELD = '.chat-input-root';
const EDITOR = '[contenteditable="true"]';

/** Для поиска по странице и проверки `matches`. */
export const CHAT_EDITOR = `${FIELD} ${EDITOR}`;

/** Поле целиком, вместе с кнопками. `from` стоит внутри него. */
export const findChatField = (from: Element | null | undefined): HTMLElement | null =>
  from?.closest<HTMLElement>(FIELD) ?? null;

/** Сам ввод: ближайший к `from`, даже если класс поля сменился. Из известного поля не выходим. */
export function findChatEditor(from: Element | null | undefined): HTMLElement | null {
  for (let parent = from?.parentElement; parent; parent = parent.parentElement) {
    const editor = parent.querySelector<HTMLElement>(EDITOR);
    if (editor) return editor;
    if (parent.matches(FIELD)) return null;
  }
  return null;
}
