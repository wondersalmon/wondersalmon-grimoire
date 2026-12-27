import { isRecord, isText, parseJson } from '../shared/guards';
import type { ModuleApi } from '../shared/vttg';

/** Столько миллисекунд соседняя вкладка учитывает чужую запись: потом журнал догонит и её. */
export const SHARED_TIME = 10_000;

/** Страница, отправленная на сервер, а в журнале на столе ещё старая. */
export interface Unseen {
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

/**
 * Страницы, которые только что записала эта или соседняя вкладка. Без памяти браузера
 * соседние вкладки друг о друге не знают, остальное работает.
 */
export function createSharedPages(api: ModuleApi) {
  const key = `${api.moduleId}:journal-unseen:${api.scene.getLoggedUserId() ?? ''}`;

  function readAll(): Record<string, unknown> {
    try {
      const pages = parseJson(localStorage.getItem(key));
      return isRecord(pages) ? pages : {};
    } catch {
      return {};
    }
  }

  const isFresh = (page: unknown): page is Record<string, unknown> =>
    isRecord(page) && typeof page.until === 'number' && page.until > Date.now();

  function write(pages: Record<string, unknown>): void {
    const fresh = Object.entries(pages).filter(([, page]) => isFresh(page));
    try {
      localStorage.setItem(key, JSON.stringify(Object.fromEntries(fresh)));
    } catch {
      // Не поместилось. Прежнюю запись убираем: по ней следующая строка затёрла бы эту.
      try {
        localStorage.removeItem(key);
      } catch {
        // Память браузера недоступна.
      }
    }
  }

  return {
    get(title: string): Unseen | undefined {
      const page = readAll()[title];
      if (!isFresh(page) || typeof page.content !== 'string') return undefined;
      const { noteId, pageId, content, isSure, stale, until } = page;
      return {
        noteId: isText(noteId) ? noteId : undefined,
        pageId: isText(pageId) ? pageId : undefined,
        content,
        isSure: isSure === true,
        // Пустое место в JSON — `null`: страницы не было.
        stale: new Set(
          Array.isArray(stale) ? stale.map((it) => (typeof it === 'string' ? it : undefined)) : [],
        ),
        until: until as number,
      };
    },
    set(title: string, page: Unseen): void {
      const shared = { ...page, stale: [...page.stale], until: Date.now() + SHARED_TIME };
      write({ ...readAll(), [title]: shared });
    },
    /** Запись журнала удалили: её страниц больше нет. */
    forget(noteId: string): void {
      const kept = Object.entries(readAll()).filter(
        ([, page]) => !isRecord(page) || page.noteId !== noteId,
      );
      write(Object.fromEntries(kept));
    },
  };
}
