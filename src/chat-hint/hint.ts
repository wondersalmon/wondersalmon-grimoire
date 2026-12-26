import './hint.css';

/** Подсказка к команде чата, пока её набирают. */
export interface Syntax {
  /** Чего ещё не хватает после набранного. Пустая строка — всё на месте. */
  missing(argumentsText: string): string;
  example: string;
}

/** Уже этого места бледный текст не прочитать. */
const MIN_WIDTH = 40;
const EDITOR = '.chat-input-root [contenteditable="true"]';

const commands = new Map<string, Syntax>();
let stopWatching: (() => void) | null = null;

/** Что подсказать к тексту в поле. `null` — это не наша команда или она уже полная. */
export function suggest(text: string): { missing: string; example: string } | null {
  // Неразрывный пробел браузер ставит в конце поля вместо обычного.
  const [, name = '', space, args = ''] =
    /^\s*\/([^\s/]+)(\s*)([\s\S]*)$/.exec(text.replace(/\u00a0/g, ' ')) ?? [];
  const syntax = commands.get(name.toLowerCase());
  const missing = syntax?.missing(args.trim());
  if (!syntax || !missing) return null;
  const isSeparated = args === '' ? space !== '' : /\s$/.test(args);
  return { missing: isSeparated ? missing : ` ${missing}`, example: syntax.example };
}

/**
 * Рисует подсказку поверх поля отдельным слоем: вставленная в само поле, она ушла бы в
 * сообщение. Разметку приложения модулям не обещают: не нашлось поле — подсказки нет, а
 * команды работают и без неё.
 */
function watchEditors(): () => void {
  const ghost = document.createElement('div');
  ghost.className = 'qol-chat-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  const line = document.createElement('div');
  line.className = 'qol-panel qol-chat-line';
  line.setAttribute('role', 'status');
  let editor: HTMLElement | null = null;

  function placeGhost(field: HTMLElement, missing: string): void {
    const content = document.createRange();
    content.selectNodeContents(field);
    const end = [...content.getClientRects()].at(-1);
    const bounds = field.getBoundingClientRect();
    const { font, paddingRight } = getComputedStyle(field);
    const width = end ? bounds.right - parseFloat(paddingRight || '0') - end.right : 0;
    ghost.hidden = !end || width < MIN_WIDTH || end.bottom > bounds.bottom + 1;
    if (!end || ghost.hidden) return;
    ghost.textContent = missing;
    Object.assign(ghost.style, {
      font,
      left: `${end.right}px`,
      top: `${end.top}px`,
      lineHeight: `${end.height}px`,
      maxWidth: `${width}px`,
    });
  }

  function placeLine(field: HTMLElement, missing: string, example: string): void {
    line.textContent = `${missing.trim()}\nНапример: ${example}`;
    // Над всей панелью чата: сразу над полем стоят кнопки кубиков.
    let panel: HTMLElement = field;
    for (let it = field.parentElement; it; it = it.parentElement) {
      if (getComputedStyle(it).position === 'fixed') panel = it;
    }
    const isLow = panel.getBoundingClientRect().height < window.innerHeight / 2;
    const { top, right } = (isLow ? panel : field).getBoundingClientRect();
    line.style.right = `${Math.max(8, window.innerWidth - right + 8)}px`;
    line.style.bottom = `${window.innerHeight - top + 8}px`;
  }

  function draw(): void {
    const hint = editor?.isConnected ? suggest(editor.innerText) : null;
    if (!editor || !hint) {
      ghost.remove();
      line.remove();
      return;
    }
    document.body.append(ghost, line);
    placeGhost(editor, hint.missing);
    placeLine(editor, hint.missing, hint.example);
  }

  let frame = 0;
  // После отправки VTTG чистит поле сам, и события `input` о том нет. Вид поля он меняет
  // уже после текста, поэтому на следующем кадре меряем ещё раз.
  const observer = new MutationObserver(() => {
    draw();
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  });

  function follow(next: HTMLElement | null): void {
    if (next === editor) return;
    observer.disconnect();
    cancelAnimationFrame(frame);
    editor = next;
    if (editor) observer.observe(editor, { childList: true, characterData: true, subtree: true });
    draw();
  }

  const findEditor = (target: EventTarget | null): HTMLElement | null =>
    target instanceof Element ? target.closest<HTMLElement>(EDITOR) : null;
  const onFocus = ({ target }: Event) => follow(findEditor(target));
  const onBlur = () => follow(null);

  document.addEventListener('focusin', onFocus);
  document.addEventListener('focusout', onBlur);
  // Прокрутка поля до самого документа не доходит, её ловим по пути вниз.
  document.addEventListener('scroll', draw, true);
  window.addEventListener('resize', draw);
  follow(findEditor(document.activeElement));

  return () => {
    follow(null);
    document.removeEventListener('focusin', onFocus);
    document.removeEventListener('focusout', onBlur);
    document.removeEventListener('scroll', draw, true);
    window.removeEventListener('resize', draw);
  };
}

/** Подсказывает синтаксис команды под любым из её имён. Возвращает действие, которое убирает подсказку. */
export function addHint(names: readonly string[], syntax: Syntax): () => void {
  for (const name of names) commands.set(name, syntax);
  if (typeof document !== 'undefined') stopWatching ??= watchEditors();

  return () => {
    for (const name of names) {
      if (commands.get(name) === syntax) commands.delete(name);
    }
    if (commands.size > 0) return;
    stopWatching?.();
    stopWatching = null;
  };
}
