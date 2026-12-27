import { type Box, findPlaces } from '../shared/places';
import type { CanvasGrid, Point } from '../shared/vttg';

/** Ширина клетки. В `gridSettings` сцены, созданной модулем, она не совпадает с настоящей. */
export function getCellSize(grid: CanvasGrid, { x, y }: Point): number {
  const xs = grid.cellPolygon(grid.cellAtPoint(x, y)).map((corner) => corner.x);
  return Math.max(...xs) - Math.min(...xs);
}

/**
 * Разброс для каждой клетки вокруг щелчка. Он один на всё прицеливание, иначе отряд
 * перестраивался бы под мышью.
 */
export function createScatter(): (count: number) => (column: number, row: number) => number {
  const shares = new Map<string, number>();
  return (count) => {
    const spread = Math.sqrt(count) * 0.9 + 0.6;
    return (column, row) => {
      const key = `${column}/${row}`;
      const share = shares.get(key) ?? Math.random();
      shares.set(key, share);
      return share * spread;
    };
  };
}

/** Места отряда врассыпную: ближние к точке клетки чаще, но не подряд. */
export function planSquad(options: {
  point: Point;
  grid: CanvasGrid;
  count: number;
  /** Сторона токена в клетках. Мелкие всё равно занимают клетку целиком. */
  scale: number;
  scatter: ReturnType<typeof createScatter>;
  taken: readonly Box[];
  bounds: { width: number; height: number };
}): Box[] {
  const { point, grid, count, scale, scatter, taken, bounds } = options;
  const cellSize = getCellSize(grid, point);
  const span = Math.max(1, Math.ceil(scale));
  const toCellCenter = ({ x, y }: Point) => grid.cellCenter(grid.cellAtPoint(x, y));
  const jitter = scatter(count);
  return findPlaces({
    // От центра клетки: пока мышь внутри неё, отряд стоит на месте.
    point: toCellCenter(point),
    sizes: Array.from({ length: count }, () => span * cellSize),
    taken,
    cellSize,
    bounds,
    toCellCenter,
    jitter: (column, row) => jitter(column, row) * cellSize * span,
  }).filter((place) => place !== null);
}

export const toCenter = ({ x, y, size }: Box): Point => ({ x: x + size / 2, y: y + size / 2 });

/**
 * Сдвигает прицел в соседнюю клетку и не выпускает его с карты. Соседа ищем мелкими шагами:
 * ряды гексов стоят ближе друг к другу, чем ширина клетки. Вторая координата остаётся
 * прежней, иначе на гексах путь вниз уводил бы вбок.
 */
export function movePoint(
  point: Point,
  step: Point,
  grid: CanvasGrid,
  bounds: { width: number; height: number },
): Point {
  // Центр обрезанной краем клетки лежит за картой: оттуда стрелки прицел уже не вернули бы.
  const clamp = (value: number, limit: number) =>
    limit > 0 ? Math.min(Math.max(value, 0), limit - 1) : value;
  const from = { x: clamp(point.x, bounds.width), y: clamp(point.y, bounds.height) };
  const centerAt = ({ x, y }: Point) => grid.cellCenter(grid.cellAtPoint(x, y));
  const start = centerAt(from);
  const stride = getCellSize(grid, from) / 10;
  const isInside = (value: number, limit: number) => limit <= 0 || (value >= 0 && value < limit);
  for (let count = 1; count <= 20; count += 1) {
    const next = { x: from.x + step.x * stride * count, y: from.y + step.y * stride * count };
    if (!isInside(next.x, bounds.width) || !isInside(next.y, bounds.height)) break;
    const center = centerAt(next);
    // Соседа сбоку не считаем: на границе двух гексов клетка меняется и без движения вперёд.
    const progress = step.x ? center.x - start.x : center.y - start.y;
    if (Math.abs(progress) < stride) continue;
    return {
      x: step.x ? clamp(center.x, bounds.width) : from.x,
      y: step.y ? clamp(center.y, bounds.height) : from.y,
    };
  }
  return from;
}
