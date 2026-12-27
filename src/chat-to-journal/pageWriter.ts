import type { JournalOutcome, ModuleApi, Note } from '../shared/vttg';
import { reloadNotes } from './reloadNotes';
import { createSharedPages, type Unseen } from './unseenPages';

/** Сколько ждать, пока сервер пришлёт сохранённую запись обратно. */
const ECHO_TIMEOUT = 3000;
const ECHO_STEP = 50;
/** Столько проверок подряд запись должна остаться в списке. */
const STEADY_STEPS = 3;

/** Столько ждём пропавшую запись. Дольше — значит, её удалили. */
const LOST_TIMEOUT = 60_000;
/** Как часто проверяем, догнал ли стол сервер. */
const WATCH_STEP = 500;

/**
 * Дописывает строки на страницы личной скрытой записи `noteTitle`.
 *
 * Дописать строку журнал не умеет, страница сохраняется целиком. Если строить её от того,
 * что показывает отставший стол, прошлая строка пропадёт. Поэтому помним отправленное, пока
 * стол его не покажет. Вызывать по одному разу за раз, см. `withTabLock`.
 */
export function createPageWriter(
  api: ModuleApi,
  onStop: (cleanup: () => void) => void,
  noteTitle: string,
) {
  /** Ключ — название страницы. */
  const unseen = new Map<string, Unseen>();
  const shared = createSharedPages(api);
  /** Отправленное, которое эта вкладка уже увидела: общую запись о нём пропускаем. */
  const settled = new Map<string, string>();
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
      .find((it) => it.title === noteTitle && it.isHidden && it.authorId === userId);
  };

  const findPage = (note: Note | null | undefined, title: string) =>
    note?.pages.find((it) => it.title === title);

  /** Сохранённое, которого на столе ещё не видно. Увиденное и потерянное забывает. */
  function findUnseen(title: string): Unseen | undefined {
    // Общая запись свежее своей: соседняя вкладка могла дописать после нас.
    const common = shared.get(title);
    const it = common && common.content !== settled.get(title) ? common : unseen.get(title);
    if (!it) return undefined;
    const page = findPage(it.noteId ? api.journal.getNote(it.noteId) : findNote(), title);
    const isOutdated = page ? it.stale.has(page.content) : Date.now() < it.until;
    if (isOutdated) return it;
    unseen.delete(title);
    settled.set(title, it.content);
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
    while (steady < STEADY_STEPS && Date.now() < deadline && !isStopped) {
      await new Promise((resolve) => setTimeout(resolve, ECHO_STEP));
      if (isStopped) break;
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
      outcome = await api.journal.createNote({ title: noteTitle, pages, isHidden: true });
    }

    if (outcome.ok || outcome.reason === 'noResponse') {
      const page: Unseen = {
        noteId: outcome.ok ? outcome.noteId : noteId,
        pageId: (outcome.ok ? outcome.pageId : undefined) ?? pageId,
        content,
        isSure: outcome.ok,
        stale: new Set([...(known?.stale ?? []), today?.content, before]),
        until: Date.now() + LOST_TIMEOUT,
      };
      settled.delete(title);
      unseen.set(title, page);
      // Соседняя вкладка могла отстать и на несколько строк.
      const older = shared.get(title)?.stale ?? [];
      shared.set(title, { ...page, stale: new Set([...older, ...page.stale]) });
    } else if (outcome.reason === 'notFound') {
      // Запись удалили: помнить о ней больше нечего.
      for (const [key, it] of unseen) if (it.noteId === noteId) unseen.delete(key);
      if (noteId) shared.forget(noteId);
    }
    return outcome;
  }

  return {
    /** Что на странице с учётом отправленного. `isSure: false` — дошло ли оно, неизвестно. */
    read(title: string): { content: string | undefined; isSure: boolean } {
      const known = findUnseen(title);
      const content = known ? known.content : findPage(findNote(), title)?.content;
      return { content, isSure: known?.isSure ?? true };
    },
    write,
    /** Ждёт, пока стол покажет записанное. Возвращает то, что на странице, или `null`. */
    async waitUntilSeen(title: string): Promise<string | null> {
      const page = unseen.get(title);
      if (!page) return null;
      const { noteId, stale } = page;
      const getNote = () => (noteId ? api.journal.getNote(noteId) : findNote());
      // Ждём сами: мелькнувшую и пропавшую страницу слежка сочла бы увиденной.
      clearInterval(watcher);
      const isSeen = await waitForChange(getNote, title, stale);
      if (isSeen) {
        unseen.delete(title);
        settled.set(title, page.content);
      }
      watchUnseen();
      return isSeen ? (findPage(getNote(), title)?.content ?? null) : null;
    },
  };
}
