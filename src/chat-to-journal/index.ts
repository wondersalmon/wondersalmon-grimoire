import type { Feature } from '../shared/featureRunner';
import { reportFailure } from '../shared/report';
import { withCleanups } from '../shared/scope';
import type { ChatMessage, JournalOutcome, Note } from '../shared/vttg';
import './journalButton.css';
import { hasText, toNoteLine, toPageTitle } from './noteText';
import { reloadNotes } from './reloadNotes';
import { createSavedIds } from './savedIds';

const ACTION = 'to-journal';
const NOTE_TITLE = 'Из чата';
/** Сколько ждать, пока сервер пришлёт сохранённую запись обратно. */
const ECHO_TIMEOUT = 3000;
const ECHO_STEP = 50;
/** Столько проверок подряд запись должна остаться в списке. */
const STEADY_STEPS = 3;

/** Столько ждём пропавшую запись. Дольше — значит, её удалили. */
const LOST_TIMEOUT = 60_000;
/** Как часто проверяем, догнал ли стол сервер. */
const WATCH_STEP = 500;

const REASONS: Record<string, string> = {
  forbidden: 'Вашей роли нельзя создавать записи журнала',
  notFound: 'Запись или страницу удалили. Сохраните ещё раз',
  outdated: 'Журнал ещё не обновился. Повторите через минуту',
};

/** Страница, отправленная на сервер, а в журнале на столе ещё старая. */
interface Unseen {
  /** Неизвестен, если сервер не ответил на создание записи. */
  noteId?: string;
  pageId?: string;
  content: string;
  /** Сервер подтвердил запись. Иначе она могла и не дойти. */
  isSure: boolean;
  /** Что стол показывал до этого. `undefined` — страницы не было. */
  stale: Set<string | undefined>;
  until: number;
}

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
      const savedIds = createSavedIds(api);
      /** О них сервер не ответил. Значение — сколько таких строк на странице, если дошло. */
      const unsureIds = new Map<string, number>();
      /**
       * Дописать строку журнал не умеет, страница сохраняется целиком. Если строить её
       * от того, что показывает отставший стол, прошлая строка пропадёт. Ключ — название.
       */
      const unseen = new Map<string, Unseen>();
      let watcher: ReturnType<typeof setInterval> | undefined;
      let isStopped = false;
      onStop(() => {
        isStopped = true;
        clearInterval(watcher);
      });

      const findNote = (): Note | undefined => {
        const userId = api.scene.getLoggedUserId();
        // Мастер видит и чужие скрытые записи, поэтому сверяем автора.
        return api.journal
          .getNotes()
          .find((it) => it.title === NOTE_TITLE && it.isHidden && it.authorId === userId);
      };

      const findPage = (note: Note | null | undefined, title: string) =>
        note?.pages.find((it) => it.title === title);

      /** Сохранённое, которого на столе ещё не видно. Увиденное и потерянное забывает. */
      function findUnseen(title: string): Unseen | undefined {
        const it = unseen.get(title);
        if (!it) return undefined;
        const page = findPage(it.noteId ? api.journal.getNote(it.noteId) : findNote(), title);
        const isOutdated = page ? it.stale.has(page.content) : Date.now() < it.until;
        if (isOutdated) return it;
        unseen.delete(title);
        return undefined;
      }

      /**
       * Следит, пока стол не догонит. Без этого страница, которую успели вернуть к
       * прежнему виду, казалась бы отставшей, и удалённая строка появилась бы снова.
       */
      function watchUnseen(): void {
        clearInterval(watcher);
        if (isStopped || unseen.size === 0) return;
        watcher = setInterval(() => {
          for (const title of [...unseen.keys()]) findUnseen(title);
          if (unseen.size === 0) clearInterval(watcher);
        }, WATCH_STEP);
      }

      /** Ждёт, пока страница на столе сменится. `false` — не дождались. */
      async function waitForChange(
        getNote: () => Note | null | undefined,
        title: string,
        stale: ReadonlySet<string | undefined>,
      ): Promise<boolean> {
        const deadline = Date.now() + ECHO_TIMEOUT;
        let steady = 0;
        let isReloaded = false;
        while (steady < STEADY_STEPS && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, ECHO_STEP));
          const note = getNote();
          // Строку не ищем: её может содержать и страница до правки.
          const content = findPage(note, title)?.content;
          steady = content && !stale.has(content) ? steady + 1 : 0;
          if (!note && !isReloaded) {
            reloadNotes();
            isReloaded = true;
          }
        }
        return steady >= STEADY_STEPS;
      }

      /** Дописывает строку. `null` — отправляет ещё раз страницу, о которой сервер промолчал. */
      async function write(title: string, line: string | null): Promise<JournalOutcome> {
        const known = findUnseen(title);
        const note = findNote();
        const today = findPage(note, title);
        const before = known ? known.content : today?.content;
        const content = [before, line].filter(Boolean).join('\n\n');
        const pageId = known?.pageId ?? today?.id;
        // Запись мог создать другой день, и на столе её тоже ещё нет.
        const created = [...unseen.values()].find(({ until }) => Date.now() < until);
        const noteId = known?.noteId ?? note?.id ?? created?.noteId;

        let outcome: JournalOutcome;
        if (noteId && pageId) {
          outcome = await api.journal.updatePage(noteId, pageId, { content });
        } else if (known || (created && !noteId)) {
          // Запись или страница на сервере, возможно, есть, но её id мы не знаем. Вторая ни к чему.
          reloadNotes();
          return { ok: false, reason: 'outdated' };
        } else if (noteId) {
          outcome = await api.journal.addPage(noteId, { title, content });
        } else {
          const pages = [{ title, content }];
          outcome = await api.journal.createNote({ title: NOTE_TITLE, pages, isHidden: true });
        }

        if (outcome.ok || outcome.reason === 'noResponse') {
          unseen.set(title, {
            noteId: outcome.ok ? outcome.noteId : noteId,
            pageId: (outcome.ok ? outcome.pageId : undefined) ?? pageId,
            content,
            isSure: outcome.ok,
            stale: new Set([...(known?.stale ?? []), today?.content, before]),
            until: Date.now() + LOST_TIMEOUT,
          });
        } else if (outcome.reason === 'notFound') {
          // Запись удалили: помнить о ней больше нечего.
          for (const [key, it] of unseen) if (it.noteId === noteId) unseen.delete(key);
        }
        return outcome;
      }

      async function save(message: ChatMessage): Promise<void> {
        const line = toNoteLine(message);
        const title = toPageTitle(message);
        const known = findUnseen(title);
        const count = countLine(known?.content ?? findPage(findNote(), title)?.content, line);
        const isKnown =
          count >= (unsureIds.get(message.id) ?? (savedIds.has(message.id) ? 1 : Infinity));
        const isResent = isKnown && known?.isSure === false;
        if (isKnown && !isResent) {
          savedIds.add(message.id);
          api.notifications.info('Уже в журнале', `Запись «${NOTE_TITLE}»`);
          return;
        }

        const outcome = await write(title, isResent ? null : line);
        if (!outcome.ok && outcome.reason !== 'noResponse') {
          const reason = REASONS[outcome.reason] ?? `Причина: ${outcome.reason}`;
          api.notifications.error('Сообщение не сохранилось', reason);
          return;
        }

        const { noteId, content, stale } = unseen.get(title)!;
        const wanted = countLine(content, line);
        if (!outcome.ok) {
          unsureIds.set(message.id, wanted);
          reloadNotes();
        }
        const getNote = () => (noteId ? api.journal.getNote(noteId) : findNote());
        // Ждём сами: мелькнувшую и пропавшую страницу слежка сочла бы увиденной.
        clearInterval(watcher);
        const isSeen = await waitForChange(getNote, title, stale);
        if (isSeen) unseen.delete(title);
        watchUnseen();
        // Сервер промолчал, но записать мог: тогда строка уже на столе.
        if (
          !outcome.ok &&
          !(isSeen && countLine(findPage(getNote(), title)?.content, line) >= wanted)
        ) {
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
            .then(() => save(message))
            .catch((error: unknown) => reportFailure(api, 'Сообщение не сохранилось', error));
          return queue;
        },
      });
      onStop(() => api.chat.unregisterMessageAction(ACTION));
    }),
};
