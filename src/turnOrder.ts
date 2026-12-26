import type { CombatEntry, Encounter } from './shared/vttg';

/** Персонаж игрока, а не чудовище мастера. */
export const hasOwner = ({ ownerIds }: Pick<CombatEntry, 'ownerIds'>): boolean => !!ownerIds?.some(Boolean);

/**
 * Кто ходит следующим. `null` — неизвестно: ходить больше некому или порядок в
 * бою не по инициативе (ход передают на выбор либо ходят сторонами).
 */
export function findNextEntry(
  { entries, currentTurnIndex }: Encounter,
  currentActorId: string,
  isDefeated: (actorId: string) => boolean,
): CombatEntry | null {
  const queue = [...entries].sort((a, b) => b.total - a.total);
  // Порядок в API не обещан: если на месте хода не тот участник, не гадаем.
  if (queue[currentTurnIndex]?.actorId !== currentActorId) return null;

  for (let step = 1; step < queue.length; step += 1) {
    const entry = queue[(currentTurnIndex + step) % queue.length]!;
    // Персонаж игрока и без здоровья ходит: он ещё может спастись.
    if (hasOwner(entry) || !isDefeated(entry.actorId)) return entry;
  }
  return null;
}
