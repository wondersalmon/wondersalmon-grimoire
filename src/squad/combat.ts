import type { HookEvents, ModuleApi } from '../shared/vttg';

/** Сколько ждать ответа сервера. */
const TIMEOUT = 5000;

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
    const timer = setTimeout(giveUp, TIMEOUT);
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

/**
 * Добавляет существ в бой, а если его нет, сначала начинает. Инициативу бросает каждому свою.
 * Возвращает, сколько существ в бой не попало или осталось без инициативы.
 */
export async function joinCombat(
  api: ModuleApi,
  creatureIds: string[],
  signal: AbortSignal,
): Promise<number> {
  const isActive = () => api.combat.getEncounter()?.isActive === true;
  if (!isActive()) {
    const isStarted = await actAndWait(api, 'combat:updated', isActive, () => api.combat.start(), signal);
    if (signal.aborted) return 0;
    if (!isStarted) return creatureIds.length;
  }

  const listAdded = () => {
    const present = new Set(api.combat.getEncounter()?.entries.map(({ actorId }) => actorId));
    return creatureIds.filter((id) => present.has(id));
  };
  await actAndWait(
    api,
    'combat:updated',
    () => listAdded().length === creatureIds.length,
    () => api.combat.add(creatureIds),
    signal,
  );
  if (signal.aborted) return 0;

  let rolled = 0;
  for (const id of listAdded()) {
    try {
      api.combat.roll(id);
      rolled += 1;
    } catch (error) {
      console.error(`[${api.moduleId}] Не удалось бросить инициативу`, error);
    }
  }
  return creatureIds.length - rolled;
}
