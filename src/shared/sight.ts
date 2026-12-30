import type { ModuleApi, Point, SightPoint, TokenDecorationContext } from './vttg';

/** Так далеко, в клетках, видит токен на карте. Дальность луч не проверяет. */
const SIGHT = 12;
/** Шаг проверки пути — доля клетки. */
const STEP = 0.1;
/** Доля роста, на которой у токена глаза: так же считает VTTG. */
const EYE_HEIGHT = 0.9;

/** Глаза токена: отсюда он смотрит и по ним его видно. */
export function toEye(
  api: ModuleApi,
  { getToken, getSize, sceneId }: TokenDecorationContext,
): SightPoint | null {
  const token = getToken();
  const range = token && api.scene.floors.getObjectVerticalRange({ kind: 'token', token }, sceneId);
  if (!range) return null;
  const half = getSize() / 2;
  const z = range.bottom + (range.top - range.bottom) * EYE_HEIGHT;
  return { x: token.x + half, y: token.y + half, z };
}

/**
 * Видит ли каждое место хоть один из смотрящих. Стены, двери, окна, этажи и туман
 * учитывает VTTG. Все лучи уходят одним вызовом: каждый сверяет всю сцену.
 */
export function areSeen(
  api: ModuleApi,
  places: readonly SightPoint[],
  viewers: readonly SightPoint[],
  cellSize: number,
): boolean[] {
  const near = places.flatMap((to, index) =>
    viewers
      .filter((from) => Math.hypot(to.x - from.x, to.y - from.y) <= SIGHT * cellSize)
      .map((from) => ({ index, ray: { from, to } })),
  );
  const seen = places.map(() => false);
  if (near.length === 0) return seen;
  const results = api.scene.sight.traceRays(near.map(({ ray }) => ray));
  near.forEach(({ index }, at) => {
    if (results[at]?.visible) seen[index] = true;
  });
  return seen;
}

/**
 * Последняя точка пути, где идущего ещё видно хотя бы одному из смотрящих. `null` — его не
 * видно с самого начала или видно до конца: тогда решать по этому расчёту нельзя.
 */
export function findExit(
  api: ModuleApi,
  from: SightPoint,
  to: Point,
  viewers: readonly SightPoint[],
  cellSize: number,
): Point | null {
  const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / (cellSize * STEP));
  const places = Array.from({ length: steps + 1 }, (_, step) => {
    const share = steps === 0 ? 0 : step / steps;
    return {
      x: from.x + (to.x - from.x) * share,
      y: from.y + (to.y - from.y) * share,
      z: from.z,
    };
  });
  const hidden = areSeen(api, places, viewers, cellSize).indexOf(false);
  if (hidden <= 0) return null;
  const { x, y } = places[hidden - 1]!;
  return { x, y };
}
