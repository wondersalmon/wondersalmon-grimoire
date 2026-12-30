import { isRecord, isText } from '../shared/guards';
import type { CombatEntry, CombatTurn, Encounter } from '../shared/vttg';

/** Предел строки в карточке чата. */
export const MAX_TEXT = 200;
/** Предел у игрока: его напоминания лежат в одной короткой настройке. */
export const MAX_PERSONAL_TEXT = 80;
export const MAX_ROUNDS = 100;

/** Кому, кроме уведомления мастеру, написать в чат. */
export type Audience = 'none' | 'gm' | 'all';

/** Когда сработать: в начале хода участника, не раньше раунда `round`. */
export interface Due {
  round: number;
  /** Последний раунд, где этот ход ещё может наступить. Дальше ждать нечего. */
  lastRound: number;
}

export interface Reminder extends Due {
  id: string;
  encounterId: string;
  actorId: string;
  /** Имя из боя: участника к сроку могут и убрать. */
  actorName: string;
  text: string;
  audience: Audience;
  /** Кто поставил. Он же пишет в чат, если мастеров несколько. */
  authorId: string;
}

/** То, что вводят в окне. */
export interface Draft {
  text: string;
  /** Через сколько раундов. Ноль — ближайший ход участника. */
  rounds: number;
  audience: Audience;
}

/** Считает срок. `turn` — чей ход сейчас, `null` — ничей. */
export function schedule(
  { round }: Pick<Encounter, 'round'>,
  turn: Pick<CombatTurn, 'actorId'> | null,
  actorId: string,
  rounds: number,
  /** Походит ли тот, чей сейчас ход, в этом раунде ещё раз. */
  hasTurnLeft = false,
): Due {
  // До первого хода VTTG держит раунд 0, а все ходы ещё впереди.
  if (round < 1) return { round: 1 + rounds, lastRound: 1 + rounds };
  if (rounds > 0) return { round: round + rounds, lastRound: round + rounds };
  // Свой ход уже начался, значит, ближайшее начало — в следующем раунде.
  if (turn?.actorId === actorId && !hasTurnLeft) return { round: round + 1, lastRound: round + 1 };
  // Был ли ход в этом раунде, узнать нельзя: порядок бывает не по инициативе.
  return { round, lastRound: round + 1 };
}

/**
 * Пора ли напомнить с началом хода `turn`. Участника могли убрать из боя или
 * пропустить: тогда его хода не дождаться, и напоминание приходит с чужим.
 * `entries` — участники этого боя, `null` — список неизвестен.
 */
export function isDue(
  { encounterId, actorId, round, lastRound }: Reminder,
  turn: CombatTurn,
  entries: readonly Pick<CombatEntry, 'actorId'>[] | null,
): boolean {
  if (encounterId !== turn.encounterId || turn.round < round) return false;
  if (turn.actorId === actorId || turn.round > lastRound) return true;
  return entries !== null && !entries.some((entry) => entry.actorId === actorId);
}

const isRound = (value: unknown): value is number => Number.isInteger(value);

/** Проверяет запись из хранилища. `null` — это не напоминание. */
export function parseReminder(value: unknown): Reminder | null {
  if (!isRecord(value)) return null;
  const { id, encounterId, actorId, actorName, text, round, lastRound, audience, authorId } = value;
  if (!isText(id) || !isText(encounterId) || !isText(actorId) || !isText(text)) return null;
  if (!isRound(round) || !isRound(lastRound)) return null;

  return {
    id,
    encounterId,
    actorId,
    actorName: isText(actorName) ? actorName : '',
    text,
    round,
    lastRound,
    audience: audience === 'gm' || audience === 'all' ? audience : 'none',
    authorId: isText(authorId) ? authorId : '',
  };
}
