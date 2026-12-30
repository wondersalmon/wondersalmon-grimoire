import type { CombatEntry, Encounter } from './vttg';

/** Персонаж игрока, а не чудовище мастера. */
export const hasOwner = ({ ownerIds }: Pick<CombatEntry, 'ownerIds'>): boolean =>
  !!ownerIds?.some(Boolean);

/** Участники боя по одному разу: ходов в раунде у участника бывает несколько. */
export const listFighters = (encounter: Encounter | null): CombatEntry[] => [
  ...new Map(encounter?.entries.map((entry) => [entry.actorId, entry])).values(),
];

const listQueue = ({ entries }: Encounter) => [...entries].sort((a, b) => b.total - a.total);

/** Порядок в API не обещан: если на месте хода не тот участник, не гадаем. */
function findTurnIndex(encounter: Encounter, queue: CombatEntry[], actorId: string): number | null {
  const { currentTurnIndex } = encounter;
  return queue[currentTurnIndex]?.actorId === actorId ? currentTurnIndex : null;
}

/** Id идущего хода: у нескольких ходов одного участника он разный. */
export function getTurnId(encounter: Encounter, currentActorId: string): string {
  const queue = listQueue(encounter);
  const index = findTurnIndex(encounter, queue, currentActorId);
  return (index === null ? undefined : queue[index]?.entryId) ?? currentActorId;
}

/** Походит ли тот, чей сейчас ход, в этом раунде ещё раз. */
export function hasTurnLeft(encounter: Encounter, currentActorId: string): boolean {
  const queue = listQueue(encounter);
  const index = findTurnIndex(encounter, queue, currentActorId);
  return index !== null && queue.slice(index + 1).some(({ actorId }) => actorId === currentActorId);
}

/**
 * Кто ходит следующим. `null` — неизвестно: ходить больше некому или порядок в
 * бою не по инициативе (ход передают на выбор либо ходят сторонами).
 */
export function findNextEntry(
  encounter: Encounter,
  currentActorId: string,
  isDefeated: (actorId: string) => boolean,
): CombatEntry | null {
  const queue = listQueue(encounter);
  const current = findTurnIndex(encounter, queue, currentActorId);
  if (current === null) return null;

  for (let step = 1; step < queue.length; step += 1) {
    const entry = queue[(current + step) % queue.length]!;
    // Персонаж игрока и без здоровья ходит: он ещё может спастись.
    if (hasOwner(entry) || !isDefeated(entry.actorId)) return entry;
  }
  return null;
}
