import type { Point } from '../shared/vttg';

/** Сколько замеров подряд токен стоит, чтобы запомнить его место. */
const REST_SAMPLES = 4;
/** Сколько замеров подряд токена не видно, чтобы поставить призрака. */
const LOST_SAMPLES = 3;
/** Столько миллисекунд после пропажи ждём от мастера, где враг скрылся. */
const EXIT_WAIT = 1500;
/** Через столько после сообщения мастера стоящий на виду враг уже никуда не скрывается. */
const EXIT_LIFETIME = 2000;
const LIFETIME_ROUNDS = 2;
const LIFETIME_MS = 60_000;

export interface Place {
  x: number;
  y: number;
  /** Сторона токена в пикселях сцены. */
  size: number;
  floorId: string;
}

/** Который сейчас час: по часам и по раундам идущего боя. */
export interface Clock {
  time: number;
  fight: { id: string; round: number } | null;
}

interface Track {
  /** Где токен нарисован в последнем замере. */
  current: Place;
  still: number;
  /**
   * Где он в последний раз стоял на виду. Уходящий в темноту токен VTTG
   * доводит до конца пути и только там прячет, поэтому место движущейся или
   * едва остановившегося токена выдало бы, куда ушёл враг.
   */
  rested: Place | null;
  /** Где он скрылся с глаз: это место присылает мастер. */
  exit: Place | null;
  exitTime: number;
  missed: number;
  /** Когда враг пропал. Есть только у призрака. */
  lostAt: Clock | null;
}

const isSamePlace = (a: Place, b: Place) =>
  a.x === b.x && a.y === b.y && a.floorId === b.floorId;

function isExpired(lostAt: Clock, now: Clock): boolean {
  if (!lostAt.fight) return now.time - lostAt.time >= LIFETIME_MS;
  return (
    now.fight?.id !== lostAt.fight.id || now.fight.round >= lostAt.fight.round + LIFETIME_ROUNDS
  );
}

/** Помнит, где каждого врага видели в последний раз. */
export function createGhostMemory() {
  const tracks = new Map<string, Track>();

  function see(tokenId: string, place: Place, time: number): void {
    const known = tracks.get(tokenId);
    if (!known || known.lostAt) {
      tracks.set(tokenId, {
        current: place,
        still: 1,
        rested: null,
        exit: null,
        exitTime: 0,
        missed: 0,
        lostAt: null,
      });
      return;
    }
    known.still = isSamePlace(known.current, place) ? known.still + 1 : 1;
    known.current = place;
    known.missed = 0;
    if (known.still < REST_SAMPLES) return;
    known.rested = place;
    // Дошёл и остановился на виду, значит, никуда не скрылся.
    if (known.still === REST_SAMPLES || time - known.exitTime > EXIT_LIFETIME) known.exit = null;
  }

  function miss(tokenId: string, track: Track, now: Clock): void {
    track.missed += 1;
    track.still = 0;
    if (track.missed < LOST_SAMPLES) return;
    if (track.rested || track.exit) track.lostAt = now;
    else tracks.delete(tokenId);
  }

  return {
    /**
     * Очередной замер: `visible` — кто сейчас на виду, `isUnknown` — о ком
     * судить рано, например токен сцена как раз пересоздаёт.
     */
    observe(
      visible: ReadonlyMap<string, Place>,
      isUnknown: (tokenId: string) => boolean,
      now: Clock,
    ): void {
      visible.forEach((place, tokenId) => see(tokenId, place, now.time));
      for (const [tokenId, track] of [...tracks]) {
        if (visible.has(tokenId)) continue;
        if (track.lostAt) {
          if (isExpired(track.lostAt, now)) tracks.delete(tokenId);
        } else if (!isUnknown(tokenId)) {
          miss(tokenId, track, now);
        }
      }
    },
    getGhosts: (): Place[] =>
      [...tracks.values()].flatMap(({ rested, exit, lostAt }) => {
        const place = exit ?? rested;
        return place && lostAt ? [place] : [];
      }),
    /** Мастер прислал, где враг скрылся. О тех, кого игрок не видел, не слушаем. */
    setExit(tokenId: string, { x, y }: Point, time: number): void {
      const track = tracks.get(tokenId);
      if (!track || (track.lostAt && time - track.lostAt.time > EXIT_WAIT)) return;
      track.exit = { ...track.current, x, y };
      track.exitTime = time;
    },
    forget: (tokenId: string) => void tracks.delete(tokenId),
    /** Стирает призраков, а о тех, кто на виду, помнит дальше. */
    clearGhosts(): void {
      for (const [tokenId, { lostAt }] of [...tracks]) if (lostAt) tracks.delete(tokenId);
    },
    clear: () => tracks.clear(),
  };
}
