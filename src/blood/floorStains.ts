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

function withTimeout(task: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Сервер не ответил')), TIMEOUT);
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
  let queue = Promise.resolve();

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
    const added = [...own.values()].flatMap(({ stain }) => stain ?? []);
    return [...saved.filter(({ seed }) => !own.has(seed)), ...added];
  }

  const read = (sceneId: string, floorId: string) =>
    readAll(sceneId, floorId).slice(-MAX_STAINS);

  async function write(
    sceneId: string,
    floorId: string,
    changes: ReadonlyArray<[seed: string, stain: Stain | null]>,
  ): Promise<void> {
    const key = `${sceneId}/${floorId}`;
    const own = edits.get(key) ?? new Map<string, Edit>();
    edits.set(key, own);
    const previous = changes.map(([seed]) => [seed, own.get(seed)] as const);
    const until = Date.now() + TIMEOUT;
    for (const [seed, stain] of changes) own.set(seed, { stain, until });
    onChange(sceneId);

    const value = { ...readOwnData(sceneId, floorId), [KEY]: read(sceneId, floorId) };
    try {
      await withTimeout(
        scene.floors.update(sceneId, floorId, { moduleData: { [moduleId]: value } }),
      );
    } catch (error) {
      for (const [seed, edit] of previous) {
        if (edit) own.set(seed, edit);
        else own.delete(seed);
      }
      onChange(sceneId);
      console.error(`[${moduleId}] Не удалось сохранить пятна крови`, error);
    }
  }

  /** Записи идут по очереди: каждая правит результат предыдущей. */
  function enqueue(task: () => Promise<void>): Promise<void> {
    queue = queue
      .then(task)
      .catch((error) => console.error(`[${moduleId}] Сбой пятен крови`, error));
    return queue;
  }

  return {
    read,

    add(sceneId: string, floorId: string, added: readonly Stain[]): Promise<void> {
      return enqueue(async () => {
        const seeds = new Set(read(sceneId, floorId).map(({ seed }) => seed));
        // Второй мастер на той же сцене записывает тот же удар. Точный повтор удара
        // на том же месте тоже отсеется: его пятно легло бы ровно поверх прежнего.
        const fresh = added.filter(({ seed }) => !seeds.has(seed));
        if (fresh.length > 0) {
          await write(sceneId, floorId, fresh.map((stain) => [stain.seed, stain]));
        }
      });
    },

    /** Убирает пятна со всех этажей сцены. */
    clear(sceneId: string): Promise<void> {
      return enqueue(async () => {
        for (const { id } of scene.floors.getFloors(sceneId)) {
          const stains = readAll(sceneId, id);
          if (stains.length > 0) await write(sceneId, id, stains.map(({ seed }) => [seed, null]));
        }
      });
    },
  };
}
