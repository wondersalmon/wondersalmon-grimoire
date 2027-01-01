import type {
  CanvasLayerContext,
  GridSettings,
  PixiGraphics,
  PixiText,
  WorldEntity,
} from '../shared/vttg';
import { describePath, readSpeed, tracePath } from './path';
import type { Route } from './route';

const COLOR = 0xff8a70;
/** Тёмная подложка: без неё зелёный путь теряется на траве, а красный — на кирпиче. */
const BACKING = { color: 0x14161c, alpha: 0.45 };
/** Рамка клетки: отступ от края и толщина, доли клетки. */
const FRAME = { inset: 0.07, width: 0.04 };
/** Подпись: доля клетки и отступ над токеном в пикселях. */
const LABEL = { size: 0.32, gap: 8 };

/** Путь токена за ход: всё, что нужно для рисунка. */
export interface Trail {
  route: Route;
  /** Сторона токена в пикселях сцены. */
  size: number;
  /** Чей токен. Игроку VTTG чужого может не дать. */
  entity: WorldEntity | null | undefined;
}

/**
 * Пройденные клетки, а без квадратной сетки — линия по остановкам. Участки на других
 * этажах не рисуем, но в длину они входят. Скорость известна не всегда: игроку чужих
 * данных VTTG может не дать.
 */
function drawPath(
  outline: PixiGraphics,
  { size, entity, route }: Trail,
  grid: GridSettings | undefined,
  floorId: string,
): void {
  const places = [route.start, ...route.stops];
  if (grid?.shape === 'square' && grid.cellSize) {
    const { cellSize } = grid;
    const speed = readSpeed(entity, grid);
    for (const { x, y, color } of tracePath(places, size, speed, grid, floorId)) {
      const corners = [x, y, x + cellSize, y, x + cellSize, y + cellSize, x, y + cellSize];
      const inset = cellSize * FRAME.inset;
      const side = cellSize - inset * 2;
      outline.poly(corners).fill(BACKING);
      outline
        .roundRect(x + inset, y + inset, side, side, cellSize * 0.1)
        .fill({ color: color ?? COLOR, alpha: 0.25 })
        .stroke({ color: color ?? COLOR, width: Math.max(2, cellSize * FRAME.width), alpha: 0.9 });
    }
    return;
  }
  const { start } = route;
  if (start.floorId === floorId)
    outline.roundRect(start.x, start.y, size, size, size / 6).fill(BACKING);
  const middle = size / 2;
  const parts = places.slice(1).flatMap((to, index) => {
    const from = places[index]!;
    if (from.floorId !== floorId || to.floorId !== floorId) return [];
    return [[from, to].flatMap(({ x, y }) => [x + middle, y + middle])];
  });
  const draw = (width: number, radius: number, color: { color: number; alpha: number }) => {
    for (const ends of parts) {
      outline.poly(ends, false).stroke({ ...color, width });
      outline.circle(ends[2]!, ends[3]!, radius).fill(color);
    }
  };
  // Сначала вся подложка: иначе она легла бы на конец прошлого отрезка.
  draw(9, 8, BACKING);
  draw(4, 5, { color: COLOR, alpha: 0.95 });
}

/** Контур на месте начала хода и путь от него. `null` — рисовать нечего. */
export function drawOutline(
  { grid, getViewedFloor }: CanvasLayerContext,
  outline: PixiGraphics,
  trail: Trail | null,
): void {
  outline.clear();
  if (!trail) return;
  const { id: viewedId } = getViewedFloor();
  drawPath(outline, trail, grid.settings, viewedId);
  const { x, y, floorId } = trail.route.start;
  if (floorId !== viewedId) return;

  const { size } = trail;
  outline
    .roundRect(x + 3, y + 3, size - 6, size - 6, size / 6)
    .fill({ color: COLOR, alpha: 0.2 })
    .stroke({ color: COLOR, width: 3, alpha: 0.95 });
}

export function createLabel({ pixi }: CanvasLayerContext): PixiText {
  const label = new pixi.Text({
    text: '',
    resolution: 3,
    style: {
      fontFamily: 'Noto Sans, sans-serif',
      fontSize: 16,
      fontWeight: 'bold',
      fill: 0xffffff,
      stroke: { color: 0x14161c, width: 4, join: 'round' },
    },
  });
  label.anchor.set(0.5, 1);
  return label;
}

/** Подпись стоит там, куда токен пришёл: этаж может быть не тот, где контур. */
export function drawLabel(
  { grid: { settings }, getViewedFloor }: CanvasLayerContext,
  label: PixiText,
  trail: Trail | null,
): void {
  label.visible = false;
  if (!trail) return;
  const { route, size, entity } = trail;
  const last = route.stops.at(-1);
  if (last?.floorId !== getViewedFloor().id) return;

  const path = describePath([route.start, ...route.stops], readSpeed(entity, settings), settings);
  if (!path) return;
  label.text = path.text;
  label.style.fill = path.color ?? 0xffffff;
  label.style.fontSize = Math.max(12, Math.round((settings?.cellSize ?? 0) * LABEL.size));
  label.position.set(last.x + size / 2, last.y - LABEL.gap);
  label.visible = true;
}
