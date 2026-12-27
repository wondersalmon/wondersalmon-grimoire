import type { HookEvents, ModuleApi } from './vttg';

/** Сколько ждать ответа сервера. */
export const COMBAT_TIMEOUT = 5000;

/** Делает `act` и ждёт, пока после события условие не станет верным. `false` — не дождались. */
function actAndWait(
  api: ModuleApi,
  event: keyof HookEvents,
  isReady: () => boolean,
  act: () => void,
  signal: AbortSignal,
): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      api.hooks.off(hookId);
      signal.removeEventListener('abort', giveUp);
      settle();
    };
    const giveUp = () => finish(() => resolve(false));
    const timer = setTimeout(giveUp, COMBAT_TIMEOUT);
    const hookId = api.hooks.on(event, () => {
      if (isReady()) finish(() => resolve(true));
    });
    signal.addEventListener('abort', giveUp);
    try {
      act();
      if (isReady()) finish(() => resolve(true));
    } catch (error) {
      finish(() => reject(error as Error));
    }
  });
}

/** Когда модуль последний раз просил начать бой, на который сервер ещё не ответил. */
const startedAt = new WeakMap<ModuleApi, number>();

/**
 * Начинает бой, если его нет, и ждёт ответа. `false` — не дождались. Пока ответа нет,
 * второй раз не просит: каждый `start` создаёт новый бой, и прежний пропал бы.
 * Ждём `combat:updated`: `combat:started` приходит не всегда.
 */
export async function ensureCombat(api: ModuleApi, signal: AbortSignal): Promise<boolean> {
  const isActive = () => api.combat.getEncounter()?.isActive === true;
  if (isActive()) return true;
  const start = () => {
    if (Date.now() - (startedAt.get(api) ?? -Infinity) < COMBAT_TIMEOUT) return;
    api.combat.start();
    startedAt.set(api, Date.now());
  };
  const isStarted = await actAndWait(api, 'combat:updated', isActive, start, signal);
  if (isStarted) startedAt.delete(api);
  return isStarted;
}

/** Добавляет в идущий бой и ждёт ответа. Возвращает тех, кто в бою появился. */
export async function addToCombat(
  api: ModuleApi,
  entityIds: readonly string[],
  signal: AbortSignal,
): Promise<string[]> {
  const listAdded = () => {
    const present = new Set(api.combat.getEncounter()?.entries.map(({ actorId }) => actorId));
    return entityIds.filter((id) => present.has(id));
  };
  await actAndWait(
    api,
    'combat:updated',
    () => listAdded().length === entityIds.length,
    () => api.combat.add([...entityIds]),
    signal,
  );
  return listAdded();
}
