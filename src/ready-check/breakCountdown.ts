import { isRecord, isText, parseJson } from '../shared/guards';
import { reportFailure } from '../shared/report';
import type { ModuleApi } from '../shared/vttg';

const KEY = 'break-countdown';

/** Отсчёт в настройке мира. */
interface Countdown {
  breakId: string;
  /** Конец по часам мастера: по нему сверяются те, кто вошёл посреди отсчёта. */
  endsAt: number;
  /** Сколько оставалось при запуске: кто в мире, считает отсюда по своим часам. */
  remaining: number;
}

function readCountdown(value: unknown): Countdown | null {
  const countdown = parseJson(value);
  if (!isRecord(countdown)) return null;
  const { breakId, endsAt, remaining } = countdown;
  if (!isText(breakId, 100) || !Number.isFinite(endsAt) || !Number.isFinite(remaining)) return null;
  return { breakId, endsAt: endsAt as number, remaining: remaining as number };
}

/**
 * Отсчёт до конца перерыва. Лежит в настройке мира, потому что менять её может только
 * мастер, а событие сокета прислал бы любой. Настройка своя, а не общая с записью о
 * перерыве: иначе отсчёт одного мастера мог бы вернуть перерыв, который закончил другой.
 */
export function createBreakCountdown(
  api: ModuleApi,
  onStop: (cleanup: () => void) => void,
  onChange: () => void,
) {
  let raw: unknown;
  /** Текущий отсчёт по своим часам. */
  let current: Pick<Countdown, 'breakId' | 'endsAt'> | null = null;
  /** Свои записи в пути: их эхо не должно вернуть прежний отсчёт. */
  let writes = 0;
  const own = new Set<unknown>();
  let hasForeign = false;
  let hasFailed = false;
  let isStopped = false;
  onStop(() => (isStopped = true));

  function take(value: unknown, isFresh: boolean): void {
    // То же значение ещё раз отсчёт заново не запускает.
    if (isStopped || value === raw) return;
    raw = value;
    const next = readCountdown(value);
    current = next && {
      breakId: next.breakId,
      endsAt: isFresh ? Date.now() + next.remaining : next.endsAt,
    };
    onChange();
  }

  raw = api.settings.get(KEY);
  current = readCountdown(raw);
  onStop(
    api.settings.onChange(KEY, (value) => {
      if (!writes) take(value, true);
      else if (!own.has(value)) hasForeign = true;
    }),
  );

  return {
    /** Конец отсчёта этого перерыва по своим часам, `null` — отсчёта нет. */
    endOf: (breakId: string) => (current?.breakId === breakId ? current.endsAt : null),
    /** Запускает отсчёт или убирает его. Мастер видит его сразу, до ответа сервера. */
    async set(breakId: string, duration: number | null): Promise<void> {
      const endsAt = Date.now() + (duration ?? 0);
      const value =
        duration === null ? '' : JSON.stringify({ breakId, endsAt, remaining: duration });
      writes += 1;
      own.add(value);
      take(value, true);
      try {
        await api.settings.set(KEY, value);
      } catch (error) {
        hasFailed = true;
        reportFailure(api, 'Отсчёт не изменился', error);
      }
      writes -= 1;
      if (writes) return;
      own.clear();
      if (hasFailed || hasForeign) take(api.settings.get(KEY), hasForeign);
      hasForeign = false;
      hasFailed = false;
    },
  };
}
