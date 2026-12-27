import type { Point, Scene, TokenDecorationContext } from './vttg';

/** Так далеко, в клетках, видит токен в VTTG 1.0.137. Спросить об этом модуль не может. */
export const SIGHT = 12;
/** Шаг проверки пути — доля клетки. */
const STEP = 0.1;

/** По какую сторону от прямой `a`–`b` лежит точка. */
const side = (a: Point, b: Point, { x, y }: Point): number =>
  Math.sign((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x));

const cross = (a: Point, b: Point, c: Point, d: Point): boolean =>
  side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);

/** Отрезки, сквозь которые на этом этаже не видно. */
export function findObstacles(
  drawings: Scene['drawings'] = [],
  floorId: string,
): Array<readonly [Point, Point]> {
  return drawings
    .filter(
      (it) =>
        it.blocksVision === true && it.doorState !== 'open' && (it.floorId ?? 'base') === floorId,
    )
    .flatMap(({ points = [] }) =>
      Array.from({ length: Math.max(0, points.length / 2 - 1) }, (_, index) => {
        const [x1, y1, x2, y2] = points.slice(index * 2, index * 2 + 4) as [
          number,
          number,
          number,
          number,
        ];
        return [
          { x: x1, y: y1 },
          { x: x2, y: y2 },
        ] as const;
      }),
    );
}

type Obstacles = ReadonlyArray<readonly [Point, Point]>;

/** Середина токена: отсюда он смотрит. */
export function toEye({ getToken, getSize }: TokenDecorationContext): Point | null {
  const token = getToken();
  const half = getSize() / 2;
  return token && { x: token.x + half, y: token.y + half };
}

/** Видит ли место хоть один из смотрящих. Расчёт приближённый: своего ответа VTTG не даёт. */
export const isSeen = (
  place: Point,
  viewers: readonly Point[],
  obstacles: Obstacles,
  cellSize: number,
): boolean =>
  viewers.some(
    (eye) =>
      Math.hypot(place.x - eye.x, place.y - eye.y) <= SIGHT * cellSize &&
      !obstacles.some(([a, b]) => cross(eye, place, a, b)),
  );

/**
 * Последняя точка пути, где идущего ещё видно хотя бы одному из смотрящих. `null` — его не
 * видно с самого начала или видно до конца: тогда решать по этому расчёту нельзя.
 */
export function findExit(
  from: Point,
  to: Point,
  viewers: readonly Point[],
  obstacles: Obstacles,
  cellSize: number,
): Point | null {
  const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / (cellSize * STEP));
  let last: Point | null = null;
  for (let step = 0; step <= steps; step += 1) {
    const share = steps === 0 ? 0 : step / steps;
    const place = { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share };
    if (!isSeen(place, viewers, obstacles, cellSize)) return last;
    last = place;
  }
  return null;
}
