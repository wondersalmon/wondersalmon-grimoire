import type { GridSettings, Point } from '../shared/vttg';

/** Цвета самого VTTG на пути до скорости; жёлтый и красный — с «Рывком» и дальше. */
export const WITHIN_SPEED = 0x4ade80;
export const WITH_DASH = 0xfacc15;
export const TOO_FAR = 0xf87171;

/** Футов в единице. В D&D 5e клетка в 5 футов — это 1,5 метра. */
const FEET: Readonly<Record<string, number>> = { ft: 1, m: 5 / 1.5 };

const UNIT_NAMES: Readonly<Record<string, string>> = { ft: 'фт', m: 'м' };

/** Клетка пути: левый верхний угол в пикселях сцены. */
export interface Cell extends Point {
  /** Докуда хватило скорости. `null` — скорость неизвестна. */
  color: number | null;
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

/** Длина перехода в клетках. Диагональ — одна клетка, как в D&D 5e: правило сцены модулю не сообщают. */
const measure = (from: Point, to: Point, cellSize: number): number =>
  Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y)) / cellSize;

const pickColor = (walked: number, speed: number): number =>
  walked < speed ? WITHIN_SPEED : walked < speed * 2 ? WITH_DASH : TOO_FAR;

/**
 * Подпись «сколько прошёл / скорость» в единицах сцены. Без скорости — только пройденное,
 * на гексах длину не считаем.
 */
export function describePath(
  places: readonly Point[],
  speed: number | null,
  grid: GridSettings | undefined,
): { text: string; color: number | null } | null {
  const { shape, cellSize, scale, units = '' } = grid ?? {};
  if (shape !== 'square' || !cellSize || !scale) return null;
  const walked = places
    .slice(1)
    .reduce((sum, place, index) => sum + measure(places[index]!, place, cellSize), 0);
  const show = (cells: number) => String(Math.round(cells * scale * 10) / 10).replace('.', ',');
  const numbers = speed ? `${show(walked)} / ${show(speed)}` : show(walked);
  return {
    text: `${numbers} ${UNIT_NAMES[units] ?? units}`.trim(),
    // Ровно на скорости ещё зелёный.
    color: speed ? pickColor(walked - 0.001, speed) : null,
  };
}

/**
 * Клетки, по которым прошёл токен, вместе с начальной. Переход считаем прямым: точек
 * поворота VTTG не сообщает. Берём только участки этажа `floorId`. Клетка, где токен был дважды, берёт последний цвет.
 */
export function tracePath(
  places: ReadonlyArray<Point & { floorId: string }>,
  size: number,
  speed: number | null,
  { cellSize = 0, offsetX = 0, offsetY = 0 }: GridSettings,
  floorId: string,
): Cell[] {
  const cells = new Map<string, Cell>();
  const width = Math.max(1, Math.round(size / cellSize));
  const toIndex = (at: number, offset: number) =>
    Math.round((at + size / 2 - offset) / cellSize - width / 2);

  function cover({ x, y }: Point, walked: number): void {
    const color = speed ? pickColor(walked - 0.001, speed) : null;
    const [column, row] = [toIndex(x, offsetX), toIndex(y, offsetY)];
    for (let index = 0; index < width * width; index += 1) {
      const [left, top] = [column + (index % width), row + Math.floor(index / width)];
      const cell = { x: left * cellSize + offsetX, y: top * cellSize + offsetY, color };
      cells.set(`${left}:${top}`, cell);
    }
  }

  let walked = 0;
  places.forEach((to, index) => {
    const from = places[index - 1] ?? to;
    const length = measure(from, to, cellSize);
    const steps = Math.max(1, Math.round(length));
    for (let step = 0; step <= steps; step += 1) {
      const share = step / steps;
      const at = { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share };
      // Перешёл на другой этаж: на каждом известен только свой конец пути.
      const isFirst = step === 0 && from.floorId === floorId;
      const isLast = step === steps && to.floorId === floorId;
      const isWhole = from.floorId === floorId && to.floorId === floorId;
      if (isWhole || isFirst || isLast) cover(at, walked + length * share);
    }
    walked += length;
  });
  return [...cells.values()];
}
