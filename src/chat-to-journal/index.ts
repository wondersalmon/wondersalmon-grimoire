import type { Feature } from '../shared/featureRunner';
import { reportFailure } from '../shared/report';
import { withCleanups } from '../shared/scope';
import type { ChatMessage, JournalOutcome, Note } from '../shared/vttg';
import './journalButton.css';
import { toNoteLine, toPageTitle, toPlainText } from './noteText';
import { reloadNotes } from './reloadNotes';

const ACTION = 'to-journal';
const NOTE_TITLE = 'Из чата';
/** Сколько ждать, пока сервер пришлёт сохранённую запись обратно. */
const ECHO_TIMEOUT = 3000;
const ECHO_STEP = 50;
/** Столько проверок подряд запись должна остаться в списке. */
const STEADY_STEPS = 3;

const REASONS: Record<string, string> = {
  forbidden: 'Вашей роли нельзя создавать записи журнала',
  noResponse: 'Сервер не ответил',
};

/**
 * Значок в углу сообщения чата дописывает его в личную скрытую запись «Из чата».
 * Страница — на каждый день. Сохраняется то, что видит сам участник.
 */
export const chatToJournal: Feature = {
  key: 'chat-to-journal',
  start: (api) =>
    withCleanups((onStop) => {
      let queue = Promise.resolve();
      const savedIds = new Set<string>();

      const findNote = (): Note | undefined => {
        const userId = api.scene.getLoggedUserId();
        // Мастер видит и чужие скрытые записи, поэтому сверяем автора.
        return api.journal
          .getNotes()
          .find((it) => it.title === NOTE_TITLE && it.isHidden && it.authorId === userId);
      };

      const findPage = (note: Note | null | undefined, title: string) =>
        note?.pages.find((it) => it.title === title);

      /** Без ожидания второе сохранение подряд не увидело бы первого и затёрло его. */
      async function waitForEcho(noteId: string, title: string, before?: string): Promise<void> {
        const deadline = Date.now() + ECHO_TIMEOUT;
        let steady = 0;
        let isReloaded = false;
        while (steady < STEADY_STEPS && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, ECHO_STEP));
          const note = api.journal.getNote(noteId);
          // Строку не ищем: её может содержать и страница до правки.
          const content = findPage(note, title)?.content;
          steady = content && content !== before ? steady + 1 : 0;
          if (!note && !isReloaded) {
            reloadNotes();
            isReloaded = true;
          }
        }
      }

      function write(title: string, line: string): Promise<JournalOutcome> {
        const note = findNote();
        const page = { title, content: line };
        if (!note) {
          return api.journal.createNote({ title: NOTE_TITLE, pages: [page], isHidden: true });
        }
        const today = findPage(note, title);
        if (!today) return api.journal.addPage(note.id, page);

        const content = today.content ? `${today.content}\n\n${line}` : line;
        return api.journal.updatePage(note.id, today.id, { content });
      }

      async function save(message: ChatMessage): Promise<void> {
        const line = toNoteLine(message);
        const title = toPageTitle(message);
        const before = findPage(findNote(), title)?.content;
        if (savedIds.has(message.id) && before?.includes(line)) {
          api.notifications.info('Уже в журнале', `Запись «${NOTE_TITLE}»`);
          return;
        }
        const outcome = await write(title, line);
        if (!outcome.ok) {
          api.notifications.error(
            'Сообщение не сохранилось',
            REASONS[outcome.reason] ?? `Причина: ${outcome.reason}`,
          );
          return;
        }
        savedIds.add(message.id);
        await waitForEcho(outcome.noteId, title, before);
        api.notifications.success('Сохранено в журнал', `Запись «${NOTE_TITLE}»`);
      }

      api.chat.registerMessageAction({
        id: ACTION,
        label: 'В журнал',
        // По этому значку кнопку узнаёт journalButton.css.
        icon: 'tabler:book-download',
        isShown: ({ type, content }) => type === 'text' && toPlainText(content) !== '',
        run({ message }) {
          queue = queue
            .then(() => save(message))
            .catch((error: unknown) => reportFailure(api, 'Сообщение не сохранилось', error));
          return queue;
        },
      });
      onStop(() => api.chat.unregisterMessageAction(ACTION));
    }),
};
