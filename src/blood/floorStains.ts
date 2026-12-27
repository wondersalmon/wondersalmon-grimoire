import type { ModuleApi } from '../shared/vttg';

/** Одно пятно на полу. */
export interface Stain {
  /** Задаёт форму. Одинаковый у одного и того же удара. */
  seed: string;
  x: number;
  y: number;
  radius: number;
  kind: string;
}

/** Данные этажа ограничены 64 КБ на все модули, поэтому старые пятна уступают место новым. */
export const MAX_STAINS = 100;
const KEY = 'blood';
/** Сколько миллисекунд ждём ответа сервера и помним свои правки. */
const TIMEOUT = 15_000;

function isStain(value: unknown): value is Stain {
  if (typeof value !== 'object' || value === null) return false;
  const { seed, x, y, radius, kind } = value as Partial<Stain>;
  return (
    typeof seed === 'string' && typeof kind === 'string' && [x, y, radius].every(Number.isFinite)
  );
}

/** Своя правка: `null` — пятно убрано. */
interface Edit {
  stain: Stain | null;
  until: number;
}

/** Записи этажа, ответа на которые мы не дождались: они ещё могут примениться. */
interface Overdue {
  count: number;
  /** Что записали на этаж после них. `null` — ничего. */
  latest: Stain[] | null;
}

class TimeoutError extends Error {
  override message = 'Сервер не ответил';
}

function withTimeout(task: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError()), TIMEOUT);
  });
  return Promise.race([task, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Хранит пятна в данных этажа: они одинаковы у всех, переживают перезагрузку
 * и не пропадают вместе с токеном. Записывать может только мастер.
 */
export function createFloorStains(
  { moduleId, scene }: ModuleApi,
  onChange: (sceneId: string) => void,
) {
  /**
   * Правки по этажам, поверх данных с сервера: этаж возвращается с опозданием,
   * и следующая запись иначе затёрла бы предыдущую.
   */
  const edits = new Map<string, Map<string, Edit>>();
  const overdue = new Map<string, Overdue>();
  let queue: Promise<unknown> = Promise.resolve();
  let isStopped = false;

  function readOwnData(sceneId: string, floorId: string): Record<string, unknown> {
    const floor = scene.floors.getFloors(sceneId).find(({ id }) => id === floorId);
    const data = floor?.moduleData?.[moduleId];
    return typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
  }

  function readAll(sceneId: string, floorId: string): Stain[] {
    const value = readOwnData(sceneId, floorId)[KEY];
    const saved = Array.isArray(value) ? value.filter(isStain) : [];
    const own = edits.get(`${sceneId}/${floorId}`);
    if (!own) return saved;

    // Добавленное уже на этаже: дальше им распоряжается сервер, иначе правка
    // вернула бы пятно, которое стёр другой мастер.
    const savedSeeds = new Set(saved.map(({ seed }) => seed));
    for (const [seed, { stain, until }] of own) {
      if (until < Date.now() || (stain && savedSeeds.has(seed))) own.delete(seed);
    }
    if (own.size === 0) edits.delete(`${sceneId}/${floorId}`);
    const added = [...own.values()].flatMap(({ stain }) => stain ?? []);
    return [...saved.filter(({ seed }) => !own.has(seed)), ...added];
  }

  const read = (sceneId: string, floorId: string) => readAll(sceneId, floorId).slice(-MAX_STAINS);

  /** Записывает пятна этажа целиком. */
  async function send(sceneId: string, floorId: string, stains: Stain[]): Promise<void> {
    const late = overdue.get(`${sceneId}/${floorId}`);
    const before = late?.latest ?? null;
    if (late) late.latest = stains;
    const value = { ...readOwnData(sceneId, floorId), [KEY]: stains };
    const task = scene.floors.update(sceneId, floorId, { moduleData: { [moduleId]: value } });
    try {
      await withTimeout(task);
    } catch (error) {
      // Эту запись мы отменяем, значит, нужной остаётся прежняя.
      if (late) late.latest = before;
      if (error instanceof TimeoutError) watchLate(sceneId, floorId, stains, task);
      throw error;
    }
  }

  /** Опоздавшая запись затирает то, что записали после неё, поэтому последнее повторяем. */
  function watchLate(sceneId: string, floorId: string, stains: Stain[], task: Promise<void>): void {
    const key = `${sceneId}/${floorId}`;
    const late = overdue.get(key) ?? { count: 0, latest: null };
    late.count += 1;
    overdue.set(key, late);
    const settle = () => {
      late.count -= 1;
      if (late.count === 0) overdue.delete(key);
    };
    const restore = async () => {
      const { latest } = late;
      settle();
      if (!latest || isStopped) return;
      const wanted = new Set(latest.map(({ seed }) => seed));
      // Чужие пятна не трогаем: убираем только то, что вернула опоздавшая запись.
      const extra = stains.filter(({ seed }) => !wanted.has(seed));
      await write(sceneId, floorId, [
        ...latest.map((stain) => [stain.seed, stain] as [string, Stain]),
        ...extra.map(({ seed }) => [seed, null] as [string, null]),
      ]);
    };
    // Через очередь: записи, которые в ней уже стоят, тоже надо учесть.
    task.then(() => void enqueue(restore), settle);
  }

  /** Возвращает, записалось ли. */
  async function write(
    sceneId: string,
    floorId: string,
    changes: ReadonlyArray<[seed: string, stain: Stain | null]>,
  ): Promise<boolean> {
    const key = `${sceneId}/${floorId}`;
    const own = edits.get(key) ?? new Map<string, Edit>();
    edits.set(key, own);
    const previous = changes.map(([seed]) => [seed, own.get(seed)] as const);
    const until = Date.now() + TIMEOUT;
    for (const [seed, stain] of changes) own.set(seed, { stain, until });
    onChange(sceneId);

    try {
      await send(sceneId, floorId, read(sceneId, floorId));
      return true;
    } catch (error) {
      for (const [seed, edit] of previous) {
        if (edit) own.set(seed, edit);
        else own.delete(seed);
      }
      onChange(sceneId);
      console.error(`[${moduleId}] Не удалось сохранить пятна крови`, error);
      return false;
    }
  }

  /** Записи идут по очереди: каждая правит результат предыдущей. */
  function enqueue<Result>(task: () => Promise<Result>): Promise<Result | undefined> {
    // Функцию могли выключить, пока запись ждала очереди.
    const run = async () => (isStopped ? undefined : task());
    const result = queue.then(run).catch((error: unknown) => {
      console.error(`[${moduleId}] Сбой пятен крови`, error);
      return undefined;
    });
    queue = result;
    return result;
  }

  return {
    read,

    add(sceneId: string, floorId: string, added: readonly Stain[]): Promise<unknown> {
      return enqueue(async () => {
        const seeds = new Set(read(sceneId, floorId).map(({ seed }) => seed));
        // Второй мастер на той же сцене записывает тот же удар. Точный повтор удара
        // на том же месте тоже отсеется: его пятно легло бы ровно поверх прежнего.
        const fresh = added.filter(({ seed }) => !seeds.has(seed));
        if (fresh.length > 0) {
          await write(
            sceneId,
            floorId,
            fresh.map((stain) => [stain.seed, stain]),
          );
        }
      });
    },

    /** Убирает пятна со всех этажей сцены. Возвращает, со всех ли вышло. */
    async clear(sceneId: string): Promise<boolean> {
      const isCleared = await enqueue(async () => {
        let isDone = true;
        for (const { id } of scene.floors.getFloors(sceneId)) {
          const stains = readAll(sceneId, id);
          // Пятна опоздавшей записи ещё не видны, но придут.
          if (stains.length === 0 && !overdue.has(`${sceneId}/${id}`)) continue;
          if (
            !(await write(
              sceneId,
              id,
              stains.map(({ seed }) => [seed, null]),
            ))
          )
            isDone = false;
        }
        return isDone;
      });
      return isCleared === true;
    },
    stop: () => void (isStopped = true),
  };
}
