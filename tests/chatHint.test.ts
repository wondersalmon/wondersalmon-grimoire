// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { addHint, suggest } from '../src/chat-hint/hint';
import { EXAMPLE, findMissing } from '../src/poll/question';

const line = () => document.querySelector('.qol-chat-line');
let stop = () => {};

beforeEach(() => {
  stop = addHint(['голос', 'vote'], { missing: findMissing, example: EXAMPLE });
});
afterEach(() => {
  stop();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('подсказка к команде', () => {
  it.each([
    ['/голос', ' Вопрос @ *Вариант *Вариант'],
    ['/голос ', 'Вопрос @ *Вариант *Вариант'],
    ['/VOTE\u00a0', 'Вопрос @ *Вариант *Вариант'],
    ['/голос Куда идём?', ' @ *Вариант *Вариант'],
    ['/голос Куда идём? ', '@ *Вариант *Вариант'],
    ['/голос Куда идём? @', ' *Вариант *Вариант'],
    ['/голос Куда идём? @ *Лес', ' *Вариант'],
  ])('«%s» → «%s»', (text, missing) => {
    expect(suggest(text)?.missing).toBe(missing);
  });

  it.each(['', 'голос', '/голосую', '/w Бард', 'Он сказал /голос', '/голос Куда? @ *Лес *Город'])(
    'молчит на «%s»',
    (text) => expect(suggest(text)).toBeNull(),
  );

  it('после снятия команды молчит', () => {
    stop();
    expect(suggest('/голос')).toBeNull();
  });
});

describe('подсказка у поля чата', () => {
  function createEditor() {
    document.body.innerHTML =
      '<div class="chat-input-root"><div class="chat-editor" contenteditable="true" tabindex="0"></div></div>' +
      '<div id="note" contenteditable="true" tabindex="0">/голос</div>';
    return document.querySelector<HTMLElement>('.chat-editor')!;
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

  it('появляется при наборе и пропадает, когда VTTG очистил поле', async () => {
    const editor = createEditor();
    editor.focus();
    expect(line()).toBeNull();
    editor.textContent = '/голос ';
    await settle();
    expect(line()?.textContent).toBe(`Вопрос @ *Вариант *Вариант\nНапример: ${EXAMPLE}`);
    editor.textContent = '';
    await settle();
    expect(line()).toBeNull();
  });

  it('пропадает, когда из поля ушли, и не трогает чужие поля', async () => {
    const editor = createEditor();
    editor.textContent = '/голос';
    editor.focus();
    expect(line()).not.toBeNull();
    document.querySelector<HTMLElement>('#note')!.focus();
    expect(line()).toBeNull();
  });

  it('с последней командой убирает за собой всё', async () => {
    const editor = createEditor();
    editor.textContent = '/голос';
    editor.focus();
    stop();
    expect(document.querySelector('.qol-chat-line, .qol-chat-ghost')).toBeNull();
    editor.textContent = '/голос ';
    await settle();
    expect(line()).toBeNull();
  });

  it('бледный текст встаёт за набранным, если есть место', () => {
    const editor = createEditor();
    editor.textContent = '/голос';
    const rect = (left: number, right: number) => new DOMRect(left, 10, right - left, 20);
    vi.spyOn(Range.prototype, 'getClientRects').mockReturnValue([rect(12, 60)] as never);
    vi.spyOn(editor, 'getBoundingClientRect').mockReturnValue(rect(0, 200));
    editor.focus();
    const ghost = document.querySelector<HTMLElement>('.qol-chat-ghost')!;
    expect([ghost.hidden, ghost.style.left, ghost.textContent]).toEqual([
      false,
      '60px',
      ' Вопрос @ *Вариант *Вариант',
    ]);

    vi.spyOn(editor, 'getBoundingClientRect').mockReturnValue(rect(0, 90));
    window.dispatchEvent(new Event('resize'));
    expect(ghost.hidden).toBe(true);
    expect(line()).not.toBeNull();
  });
});
