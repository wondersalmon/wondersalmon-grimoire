/** Используемая часть стора `@/stores/worldStore`. */
interface WorldStore {
  currentUser?: { username?: unknown } | null;
  isGamePaused?: boolean;
  setGamePaused?(isPaused: boolean): void;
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
