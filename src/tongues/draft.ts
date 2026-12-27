/** К этому времени VTTG уже очистил поле чата после отправки. */
export const RESTORE_DELAY = 50;

/** Поле чата, рядом с которым стоит список языков. */
function findEditor(): HTMLElement | null {
  let parent = document.querySelector('.qol-tongues__toggle')?.parentElement;
  while (parent) {
    const editor = parent.querySelector<HTMLElement>('[contenteditable="true"]');
    if (editor) return editor;
    parent = parent.parentElement;
  }
  return null;
}

/** Текст сообщения таким, каким его набирали: модулю VTTG отдаёт его разметкой. */
export function toPlainText(content: string): string {
  const { body } = new DOMParser().parseFromString(content, 'text/html');
  body.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  return body.textContent ?? '';
}

/**
 * Возвращает в поле чата текст, который не ушёл: VTTG очищает поле, даже если
 * отправку отменил модуль. `false` — вернуть не вышло.
 */
export function restoreDraft(text: string): boolean {
  const editor = findEditor();
  // Человек уже набирает другое: своё не навязываем.
  if (!editor || editor.innerText.trim()) return editor?.innerText.trim() === text.trim();
  editor.focus();
  // Поле могли убрать с экрана: в чужое поле тайный текст вставлять нельзя.
  if (document.activeElement !== editor) return false;
  // Команда устарела, но только она вводит текст так же, как человек: его видит и VTTG.
  text.split('\n').forEach((line, index) => {
    // Перенос внутри insertText стал бы отдельным блоком, а его VTTG при отправке теряет.
    if (index > 0) document.execCommand('insertLineBreak');
    document.execCommand('insertText', false, line);
  });
  return editor.innerText.trim() !== '';
}
