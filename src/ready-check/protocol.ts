import { isRecord, isText, parseJson } from '../shared/guards';
import { isWorldFile } from './portrait';

/** Отметка участника на перерыве. `waiting` — ещё ничего не нажал. */
export type Status = 'waiting' | 'back' | 'away';

export interface Person {
  userId: string;
  name: string;
  status: Status;
  /** Портрет персонажа, файл этого мира. Находит мастер: он видит всех персонажей. */
  avatar?: string;
}

/** Перерыв в том виде, в каком его рассылает мастер. */
export interface BreakState {
  id: string;
  /** Растёт с каждой правкой: по нему отбрасываются опоздавшие рассылки. */
  revision: number;
  /** Сколько миллисекунд идёт. Не время начала: часы у участников расходятся. */
  elapsed: number;
  /** Сколько осталось до конца отсчёта, `null` — отсчёта нет. */
  remaining: number | null;
  people: Person[];
}

export interface Hello {
  userId: string;
  name: string;
  isGM: boolean;
}

export interface Answer {
  breakId: string;
  userId: string;
  name: string;
  status: Status;
}

const MAX_TEXT = 100;
export const MAX_PEOPLE = 50;
/** Столько правок за перерыв не сделать, а испорченный счётчик остановил бы рассылки. */
const MAX_REVISION = 1_000_000;
const STATUSES: readonly unknown[] = ['waiting', 'back', 'away'];

const isShort = (value: unknown): value is string => isText(value, MAX_TEXT);
const isRevision = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_REVISION;
const isStatus = (value: unknown): value is Status => STATUSES.includes(value);

// Событие сокета может прислать любой участник, поэтому форму проверяем целиком.

function readPerson(value: unknown): Person | null {
  if (!isRecord(value)) return null;
  const { userId, name, status, avatar } = value;
  if (!isShort(userId) || !isShort(name) || !isStatus(status)) return null;
  return { userId, name, status, ...(isWorldFile(avatar) && { avatar }) };
}

/** Перерыв «из будущего» игрок не сменил бы на настоящий. */
const isElapsed = (value: unknown): boolean =>
  typeof value === 'number' && value >= 0 && value < 24 * 60 * 60_000;

export function readHello(value: unknown): Hello | null {
  if (!isRecord(value) || !isShort(value.userId) || !isShort(value.name)) return null;
  return { userId: value.userId, name: value.name, isGM: value.isGM === true };
}

export function readAnswer(value: unknown): Answer | null {
  const person = readPerson(value);
  if (!person || !isRecord(value) || !isShort(value.breakId)) return null;
  const { userId, name, status } = person;
  return { userId, name, status, breakId: value.breakId };
}

export function readState(value: unknown): BreakState | null {
  if (!isRecord(value)) return null;
  const { id, revision, elapsed, remaining, people } = value;
  if (!isShort(id) || !isRevision(revision) || !isElapsed(elapsed)) return null;
  if (remaining !== null && !Number.isFinite(remaining)) return null;
  if (!Array.isArray(people) || people.length > MAX_PEOPLE) return null;

  const known = people.map(readPerson);
  if (known.includes(null)) return null;
  return {
    id,
    revision,
    elapsed: elapsed as number,
    remaining: remaining as number | null,
    people: known as Person[],
  };
}

/** Запись о перерыве в настройке мира. Меняет её только мастер. */
export interface Mark {
  id: string;
  isOver: boolean;
  /** Мастер поставил свою паузу: с концом перерыва она остаётся. */
  isPaused: boolean;
}

export function readMark(value: unknown): Mark | null {
  const mark = parseJson(value);
  if (!isRecord(mark) || !isShort(mark.id)) return null;
  return { id: mark.id, isOver: mark.isOver === true, isPaused: mark.isPaused === true };
}
