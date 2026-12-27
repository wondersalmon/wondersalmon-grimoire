import type { Point } from '../shared/vttg';

export interface Box extends Point {
  /** `x` и `y` — левый верхний угол. */
  size: number;
}

/** Зазор в пикселях: соседние клетки касаются краями, но не пересекаются. */
const GAP = 1;

const overlaps = (a: Box, b: Box): boolean =>
  a.x < b.x + b.size - GAP &&
  b.x < a.x + a.size - GAP &&
  a.y < b.y + b.size - GAP &&
  b.y < a.y + a.size - GAP;

/**
 * Подбирает токенам места вокруг точки: ближайшие свободные клетки без
 * наложений и внутри карты. Кому места не нашлось, тот получает `null`.
 */
export function findPlaces(options: {
  point: Point;
  sizes: readonly number[];
  taken: readonly Box[];
  cellSize: number;
  bounds: { width: number; height: number };
  /** Центр клетки, в которую попала точка. */
  toCellCenter(point: Point): Point;
  /** Сколько пикселей добавить к расстоянию до клетки, чтобы места легли не строем. */
  jitter?(column: number, row: number): number;
}): Array<Box | null> {
  const { point, sizes, cellSize, bounds, toCellCenter, jitter } = options;
  const taken = [...options.taken];
  const largest = Math.max(cellSize, ...sizes);
  // Квадрат с запасом: в него помещается вся группа, даже если половина занята.
  const reach = Math.ceil(Math.sqrt(sizes.length * 4)) * Math.ceil(largest / cellSize) + 2;

  const cells = new Map<string, Point & { rank: number }>();
  for (let row = -reach; row <= reach; row += 1) {
    for (let column = -reach; column <= reach; column += 1) {
      const near = { x: point.x + column * cellSize, y: point.y + row * cellSize };
      const center = toCellCenter(near);
      const distance = Math.hypot(center.x - point.x, center.y - point.y);
      const rank = distance + (jitter?.(column, row) ?? 0);
      cells.set(`${center.x}/${center.y}`, { ...center, rank });
    }
  }
  const nearest = [...cells.values()].sort((a, b) => a.rank - b.rank);

  return sizes.map((size) => {
    for (const { x, y } of nearest) {
      const box = { x: x - cellSize / 2, y: y - cellSize / 2, size };
      const isInside =
        box.x >= -GAP &&
        box.y >= -GAP &&
        box.x + size <= bounds.width + GAP &&
        box.y + size <= bounds.height + GAP;
      if (!isInside || taken.some((other) => overlaps(box, other))) continue;

      taken.push(box);
      return box;
    }
    return null;
  });
}
