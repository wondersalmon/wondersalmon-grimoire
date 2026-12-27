import type { Feature } from '../shared/featureRunner';
import { reportFailure } from '../shared/report';
import { withCleanups } from '../shared/scope';
import { withTabLock } from '../shared/tabLock';
import type { ChatMessage } from '../shared/vttg';
import './journalButton.css';
import { hasText, toNoteLine, toPageTitle } from './noteText';
import { createPageWriter } from './pageWriter';
import { reloadNotes } from './reloadNotes';
import { createSavedIds } from './savedIds';

const ACTION = 'to-journal';
const NOTE_TITLE = 'Из чата';

const REASONS: Record<string, string> = {
  forbidden: 'Вашей роли нельзя создавать записи журнала',
  notFound: 'Запись или страницу удалили. Сохраните ещё раз',
  outdated: 'Журнал ещё не обновился. Повторите через минуту',
};

/** Сколько раз строка есть на странице. Сверяет целиком: «да» есть и в начале «да, конечно». */
const countLine = (content: string | undefined, line: string): number =>
  (content ?? '').split('\n\n').filter((it) => it.trim() === line.trim()).length;

/**
 * Значок в углу сообщения чата дописывает его в личную скрытую запись «Из чата».
 * Страница — на каждый день. Сохраняется то, что видит сам участник.
 */
export const chatToJournal: Feature = {
  key: 'chat-to-journal',
  start: (api) =>
    withCleanups((onStop) => {
      let queue = Promise.resolve();
      let isStopped = false;
      onStop(() => (isStopped = true));
      const savedIds = createSavedIds(api);
      const pages = createPageWriter(api, onStop, NOTE_TITLE);
      /** О них сервер не ответил. Значение — сколько таких строк на странице, если дошло. */
      const unsureIds = new Map<string, number>();
      // Две вкладки одного участника пишут одну страницу: по очереди, иначе строка пропадёт.
      const lock = `${api.moduleId}:journal:${api.scene.getLoggedUserId() ?? ''}`;

      async function save(message: ChatMessage): Promise<void> {
        if (isStopped) {
          // Пока сообщение ждало очереди, мастер выключил функцию.
          const reason = 'Мастер выключил «Заметки из чата»';
          api.notifications.warning('Сообщение не сохранилось', reason);
          return;
        }
        const line = toNoteLine(message);
        const title = toPageTitle(message);
        const { content, isSure } = pages.read(title);
        const count = countLine(content, line);
        const isKnown =
          count >= (unsureIds.get(message.id) ?? (savedIds.has(message.id) ? 1 : Infinity));
        if (isKnown && isSure) {
          savedIds.add(message.id);
          api.notifications.info('Уже в журнале', `Запись «${NOTE_TITLE}»`);
          return;
        }

        const outcome = await pages.write(title, isKnown ? null : line);
        if (!outcome.ok && outcome.reason !== 'noResponse') {
          const reason = REASONS[outcome.reason] ?? `Причина: ${outcome.reason}`;
          api.notifications.error('Сообщение не сохранилось', reason);
          return;
        }

        const wanted = isKnown ? count : count + 1;
        if (!outcome.ok) {
          unsureIds.set(message.id, wanted);
          reloadNotes();
        }
        const seen = await pages.waitUntilSeen(title);
        // Сервер промолчал, но записать мог: тогда строка уже на столе.
        if (!outcome.ok && countLine(seen ?? undefined, line) < wanted) {
          api.notifications.warning(
            'Неизвестно, сохранилось ли сообщение',
            `Сервер не ответил. Проверьте запись «${NOTE_TITLE}»`,
          );
          return;
        }
        unsureIds.delete(message.id);
        savedIds.add(message.id);
        api.notifications.success('Сохранено в журнал', `Запись «${NOTE_TITLE}»`);
      }

      api.chat.registerMessageAction({
        id: ACTION,
        label: 'В журнал',
        // По этому значку кнопку узнаёт journalButton.css.
        icon: 'tabler:book-download',
        isShown: ({ type, content }) => type === 'text' && hasText(content),
        run({ message }) {
          queue = queue
            .then(() => withTabLock(lock, () => save(message)))
            .catch((error: unknown) => reportFailure(api, 'Сообщение не сохранилось', error));
          return queue;
        },
      });
      onStop(() => api.chat.unregisterMessageAction(ACTION));
    }),
};
