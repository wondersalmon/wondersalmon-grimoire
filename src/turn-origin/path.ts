import type { GridSettings, Point } from '../shared/vttg';

/** Цвета самого VTTG на пути до скорости; жёлтый и красный — с «Рывком» и дальше. */
export const WITHIN_SPEED = 0x4ade80;
export const WITH_DASH = 0xfacc15;
export const TOO_FAR = 0xf87171;

/** Футов в единице. В D&D 5e клетка в 5 футов — это 1,5 метра. */
const FEET: Readonly<Record<string, number>> = { ft: 1, m: 5 / 1.5 };

export interface PathPart {
  from: Point;
  to: Point;
  color: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/**
 * Скорость в клетках сцены. Поля `system` у каждой системы свои, мы знаем только D&D 5e;
 * на гексах длину не считаем. Там вернётся `null`, и линия останется одного цвета.
 */
export function readSpeed(entity: unknown, grid: GridSettings | undefined): number | null {
  const movement = isRecord(entity) && isRecord(entity.system) ? entity.system.movement : null;
  if (!isRecord(movement) || grid?.shape !== 'square') return null;
  const { walk, fly, swim, climb, burrow, units } = movement;
  // Как именно шёл токен, неизвестно, поэтому берём самый быстрый способ.
  const speeds = [walk, fly, swim, climb, burrow].filter((it) => typeof it === 'number');
  const speed = Math.max(0, ...speeds) * (FEET[String(units)] ?? 0);
  const cell = (grid.scale ?? 0) * (FEET[String(grid.units)] ?? 0);
  return speed > 0 && cell > 0 ? speed / cell : null;
}

/**
 * Делит каждый переход между остановками на части по цветам: до скорости, с «Рывком» и
 * дальше. Диагональ считаем за одну клетку, как в D&D 5e: правило сцены модулю не сообщают.
 */
export function colorPath(places: readonly Point[], speed: number, cellSize: number): PathPart[][] {
  let walked = 0;
  return places.slice(1).map((end, index) => {
    const start = places[index]!;
    const [dx, dy] = [end.x - start.x, end.y - start.y];
    const length = Math.max(Math.abs(dx), Math.abs(dy)) / cellSize;
    const at = (distance: number): Point => {
      const share = (distance - walked) / length;
      return { x: start.x + dx * share, y: start.y + dy * share };
    };
    const limits = [speed, speed * 2].filter((it) => it > walked && it < walked + length);
    const points = [start, ...limits.map(at), end];
    const reached = [walked, ...limits];
    walked += length;
    return points.slice(1).map((to, step) => {
      const from = reached[step]!;
      const color = from < speed ? WITHIN_SPEED : from < speed * 2 ? WITH_DASH : TOO_FAR;
      return { from: points[step]!, to, color };
    });
  });
}
