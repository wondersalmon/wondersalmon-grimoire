import { addToCombat, ensureCombat } from '../shared/combat';
import type { ModuleApi } from '../shared/vttg';

/**
 * Добавляет существ в бой, а если его нет, сначала начинает. Инициативу бросает каждому свою.
 * Возвращает, сколько существ в бой не попало или осталось без инициативы.
 */
export async function joinCombat(
  api: ModuleApi,
  creatureIds: string[],
  signal: AbortSignal,
): Promise<number> {
  const isStarted = await ensureCombat(api, signal);
  if (signal.aborted) return 0;
  if (!isStarted) return creatureIds.length;

  const added = await addToCombat(api, creatureIds, signal);
  if (signal.aborted) return 0;

  let rolled = 0;
  for (const id of added) {
    try {
      api.combat.roll(id);
      rolled += 1;
    } catch (error) {
      console.error(`[${api.moduleId}] Не удалось бросить инициативу`, error);
    }
  }
  return creatureIds.length - rolled;
}
