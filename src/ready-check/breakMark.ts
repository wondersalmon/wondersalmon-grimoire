import { reportFailure } from '../shared/report';
import type { ModuleApi } from '../shared/vttg';
import { type Mark, readMark } from './protocol';

const KEY = 'break';

/**
 * Идёт ли перерыв и какой — в настройке мира. Менять её может только мастер, поэтому
 * начать или закончить перерыв за него событием сокета нельзя.
 */
export function createBreakMark(
  api: ModuleApi,
  onStop: (cleanup: () => void) => void,
  onChange: (mark: Mark | null) => void,
) {
  let mark = readMark(api.settings.get(KEY));
  /** Своя запись в пути. До ответа чужая не решает: последней может оказаться и наша. */
  let sending: string | null = null;
  /** Пока она шла, перерыв записал и другой мастер. */
  let hasForeign = false;
  let isStopped = false;
  onStop(() => (isStopped = true));

  function follow(value: unknown): void {
    mark = readMark(value);
    if (!isStopped) onChange(mark);
  }

  onStop(
    api.settings.onChange(KEY, (value) => {
      if (sending === null || value === sending) follow(value);
      else hasForeign = true;
    }),
  );

  return {
    get: () => mark,
    isActive: (id: string) => mark?.id === id && !mark.isOver,
    /** `false` — не записалось, и об этом уже сказано. */
    async save(next: Mark, failure: string): Promise<boolean> {
      const value = JSON.stringify(next);
      sending = value;
      hasForeign = false;
      let isSaved = false;
      try {
        await api.settings.set(KEY, value);
        isSaved = true;
      } catch (error) {
        reportFailure(api, failure, error);
      }
      sending = null;
      follow(isSaved && !hasForeign ? value : api.settings.get(KEY));
      return isSaved;
    },
    isSaving: () => sending !== null,
  };
}
