/** Используемая часть стора `@/stores/worldStore`. */
interface WorldStore {
  currentUser?: { username?: unknown } | null;
  isGamePaused?: boolean;
  setGamePaused?(isPaused: boolean): void;
  currentWorld?: { creatures?: unknown } | null;
}

/**
 * Главный стор приложения. Описан для игровых систем, модулям его не обещают,
 * поэтому всё, что на нём построено, должно работать и без него.
 */
export function getWorldStore(): WorldStore | null {
  try {
    const useWorldStore = globalThis.__VTTHost?.['@/stores/worldStore']?.useWorldStore;
    return typeof useWorldStore === 'function' ? (useWorldStore() as WorldStore) : null;
  } catch {
    return null;
  }
}

/** Образец для отряда. */
export interface Creature {
  id: string;
  /** Пусто — имя узнать не удалось. */
  name: string;
  /** Сторона токена в клетках. */
  scale: number;
  /** Формула хитов из листа. */
  formula?: string;
  maxHitPoints?: number;
}

const toRecord = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

function listCreatures(): Array<Record<string, unknown>> {
  const creatures = getWorldStore()?.currentWorld?.creatures;
  return Array.isArray(creatures) ? creatures.map(toRecord) : [];
}

/** Существо из списка мира: `scene.getAllActors` их не отдаёт. Чего не нашли, того в ответе нет. */
export function findCreature(id: string): Creature {
  const { name, system, token } = listCreatures().find((it) => it.id === id) ?? {};
  const { formula, max } = toRecord(toRecord(system).hitPoints);
  const { scale } = toRecord(token);
  return {
    id,
    name: typeof name === 'string' ? name : '',
    scale: typeof scale === 'number' && scale > 0 ? scale : 1,
    ...(typeof formula === 'string' && formula.trim() && { formula: formula.trim() }),
    ...(typeof max === 'number' && max > 0 && { maxHitPoints: max }),
  };
}

export function listCreatureNames(ids: readonly string[]): string[] {
  const wanted = new Set<unknown>(ids);
  return listCreatures().flatMap(({ id, name }) =>
    wanted.has(id) && typeof name === 'string' ? name : [],
  );
}
