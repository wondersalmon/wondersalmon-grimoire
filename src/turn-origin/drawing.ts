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
      outline
        .poly(corners)
        .fill({ color: color ?? COLOR, alpha: 0.13 })
        .stroke({ color: color ?? COLOR, width: 1, alpha: 0.35 });
    }
    return;
  }
  const middle = size / 2;
  places.slice(1).forEach((to, index) => {
    const from = places[index]!;
    if (from.floorId !== floorId || to.floorId !== floorId) return;
    const ends = [from, to].flatMap(({ x, y }) => [x + middle, y + middle]);
    outline.poly(ends, false).stroke({ color: COLOR, width: 3, alpha: 0.7 });
    outline.circle(to.x + middle, to.y + middle, 5).fill({ color: COLOR, alpha: 0.9 });
  });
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
    .fill({ color: COLOR, alpha: 0.12 })
    .stroke({ color: COLOR, width: 3, alpha: 0.8 });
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
