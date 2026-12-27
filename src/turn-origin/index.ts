import type { Feature } from '../shared/featureRunner';
import { listen, withCleanups } from '../shared/scope';
import type {
  CanvasLayerContext,
  GridSettings,
  PixiGraphics,
  PixiText,
  Point,
  TokenDecorationContext,
} from '../shared/vttg';
import { describePath, readSpeed, tracePath } from './path';

const ID = 'turn-origin';
const LABEL_ID = 'turn-origin-distance';
const COLOR = 0xff8a70;
/** Подпись: доля клетки и отступ над токеном в пикселях. */
const LABEL = { size: 0.32, gap: 8 };

interface Stop extends Point {
  floorId: string;
  /** Когда токен сюда пришёл. */
  time: number;
}

/** Дальше линия всё равно нечитаема. */
const MAX_STOPS = 100;
/** Смена этажа за столько миллисекунд после остановки — часть того же перемещения. */
const SAME_MOVE = 500;
/**
 * Вернули на прежнее место так быстро — это поправка или Ctrl+Z, а не ходьба. Отличить
 * их иначе нельзя: VTTG сообщает о них как об обычном перемещении.
 */
const CORRECTION = 5000;

const isSamePlace = (a: Stop, b: Stop) => a.x === b.x && a.y === b.y && a.floorId === b.floorId;

interface Origin extends Stop {
  sceneId: string;
  tokenId: string;
  size: number;
  /** Остановки за ход: левый верхний угол и этаж. */
  stops: Stop[];
}

/**
 * Контур на месте, где токен начал ход, пройденные клетки и расстояние над ним самим.
 * Сам VTTG показывает клетки, только пока токен тащат, и только тому, кто его тащит.
 * Модулю он сообщает лишь начало и конец перемещения, поэтому обход угла одним
 * перетаскиванием выглядит прямой.
 */
export const turnOrigin: Feature = {
  key: ID,
  start: (api) =>
    withCleanups((onStop) => {
      const tokens = new Map<string, TokenDecorationContext>();
      const layers = new Map<CanvasLayerContext, PixiGraphics>();
      const labels = new Map<CanvasLayerContext, PixiText>();
      let origin: Origin | null = null;

      function findToken(tokenId: string) {
        return api.scene.getCurrentScene()?.tokens.find(({ id }) => id === tokenId);
      }

      /**
       * Игроку показываем только персонажей игроков: контур лежит на карте, а не
       * на токене, и в разведанной темноте выдал бы, где стояло чудовище.
       */
      function mayShow(actorId: string): boolean {
        if (api.scene.isGM()) return true;
        const entry = api.combat.getEncounter()?.entries.find((it) => it.actorId === actorId);
        return !!entry?.ownerIds?.some(Boolean);
      }

      function remember(actorId: string): void {
        const scene = api.scene.getCurrentScene();
        const token = scene?.tokens.find((it) => it.actorId === actorId);
        const size = token && tokens.get(token.id)?.getSize();
        origin = null;
        if (!scene || !token || !size || !mayShow(actorId)) return;

        const { id: tokenId, x, y, floorId = 'base' } = token;
        origin = { sceneId: scene.id, tokenId, floorId, x, y, size, time: Date.now(), stops: [] };
      }

      /** Последняя поправка: этаж мог смениться, и тогда это не она. */
      let dropped: Stop[] = [];

      /** Дошёл обратно — путь складывается, а поправку и подъём на месте убираем. */
      function dropCorrection({ stops, ...start }: Origin): void {
        const [before, last, now] = [start, ...stops].slice(-3);
        if (!before || !last || !now || !isSamePlace(before, now)) return;
        const isOnSpot = last.x === now.x && last.y === now.y;
        if (!isOnSpot && now.time - last.time > CORRECTION) return;
        dropped = stops.splice(-2);
        // Следующий Ctrl+Z подряд — тоже поправка.
        const left = stops.at(-1);
        if (left) left.time = now.time;
      }

      function addStop(start: Origin, { x, y }: Point): void {
        const { stops, tokenId } = start;
        const floorId = findToken(tokenId)?.floorId ?? 'base';
        const stop = { x, y, floorId, time: Date.now() };
        if (stops.length >= MAX_STOPS || isSamePlace(stops.at(-1) ?? start, stop)) return;
        stops.push(stop);
        dropped = [];
        dropCorrection(start);
      }

      /**
       * `token:moved` приходит раньше, чем меняются данные сцены, поэтому этаж остановки
       * уточняем здесь. Токен сменил этаж на месте — это ещё одна остановка.
       */
      function changeFloor(start: Origin, floorId: string): void {
        const { stops } = start;
        if (Date.now() - (dropped.at(-1)?.time ?? 0) < SAME_MOVE) stops.push(...dropped);
        dropped = [];
        const last = stops.at(-1);
        const { x, y, floorId: from } = last ?? start;
        if (from === floorId) return;
        if (last && Date.now() - last.time < SAME_MOVE) last.floorId = floorId;
        else if (stops.length < MAX_STOPS) stops.push({ x, y, floorId, time: Date.now() });
        dropCorrection(start);
      }

      /**
       * Пройденные клетки, а без квадратной сетки — линия по остановкам. Участки на других
       * этажах не рисуем, но в длину они входят. Скорость известна не всегда: игроку чужих
       * данных VTTG может не дать.
       */
      function drawPath(
        outline: PixiGraphics,
        { size, stops, tokenId, ...start }: Origin,
        grid: GridSettings | undefined,
        floorId: string,
      ): void {
        const places: Stop[] = [start, ...stops];
        if (grid?.shape === 'square' && grid.cellSize) {
          const { cellSize } = grid;
          const speed = readSpeed(tokens.get(tokenId)?.getEntity(), grid);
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

      /** Начало хода, если его пора показывать на этой сцене: токен на виду и сдвинулся. */
      function findMoved(sceneId: string, position?: Point): Origin | null {
        if (origin?.sceneId !== sceneId) return null;
        const token = findToken(origin.tokenId);
        const { x, y, floorId } = origin;
        if (!token || (token.hidden && !api.scene.isGM())) return null;
        const end = position ?? token;
        const isBack =
          origin.stops.length === 0 &&
          end.x === x &&
          end.y === y &&
          (token.floorId ?? 'base') === floorId;
        return isBack ? null : origin;
      }

      function draw(
        { scene, grid, getViewedFloor }: CanvasLayerContext,
        outline: PixiGraphics,
        moved = findMoved(scene.id),
      ): void {
        outline.clear();
        if (moved?.sceneId !== scene.id) return;
        const { id: viewedId } = getViewedFloor();
        drawPath(outline, moved, grid.settings, viewedId);
        if (moved.floorId !== viewedId) return;

        const { x, y, size } = moved;
        outline
          .roundRect(x + 3, y + 3, size - 6, size - 6, size / 6)
          .fill({ color: COLOR, alpha: 0.12 })
          .stroke({ color: COLOR, width: 3, alpha: 0.8 });
      }

      /** Подпись стоит там, куда токен пришёл: этаж может быть не тот, где контур. */
      function drawLabel(
        { scene, grid: { settings }, getViewedFloor }: CanvasLayerContext,
        label: PixiText,
        moved = findMoved(scene.id),
      ): void {
        label.visible = false;
        if (moved?.sceneId !== scene.id) return;
        const last = moved.stops.at(-1);
        if (last?.floorId !== getViewedFloor().id) return;

        const speed = readSpeed(tokens.get(moved.tokenId)?.getEntity(), settings);
        const path = describePath([moved, ...moved.stops], speed, settings);
        if (!path) return;
        label.text = path.text;
        label.style.fill = path.color ?? 0xffffff;
        label.style.fontSize = Math.max(12, Math.round((settings?.cellSize ?? 0) * LABEL.size));
        label.position.set(last.x + moved.size / 2, last.y - LABEL.gap);
        label.visible = true;
      }

      function redraw(moved = origin && findMoved(origin.sceneId)): void {
        layers.forEach((outline, context) => draw(context, outline, moved));
        labels.forEach((label, context) => drawLabel(context, label, moved));
      }

      function forget(): void {
        origin = null;
        redraw();
      }

      api.canvas.registerTokenDecoration({
        id: 'turn-origin-size',
        create(context) {
          tokens.set(context.tokenId, context);
          if (context.sceneId === origin?.sceneId && context.tokenId === origin.tokenId) redraw();
          return () => {
            if (tokens.get(context.tokenId) === context) tokens.delete(context.tokenId);
          };
        },
        update: ({ tokenId }) => {
          if (tokenId === origin?.tokenId) redraw();
        },
      });
      onStop(() => api.canvas.unregisterTokenDecoration('turn-origin-size'));

      api.canvas.registerLayer({
        id: ID,
        level: 'below-tokens',
        floorScope: 'viewed',
        create(context) {
          const outline = new context.pixi.Graphics();
          context.container.addChild(outline);
          layers.set(context, outline);
          context.onFloorChange(() => draw(context, outline));
          draw(context, outline);
          return () => layers.delete(context);
        },
      });
      onStop(() => api.canvas.unregisterLayer(ID));

      // Отдельный слой: в толпе соседний токен закрыл бы подпись.
      api.canvas.registerLayer({
        id: LABEL_ID,
        level: 'below-fog',
        floorScope: 'viewed',
        create(context) {
          const label = new context.pixi.Text({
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
          context.container.addChild(label);
          labels.set(context, label);
          context.onFloorChange(() => drawLabel(context, label));
          drawLabel(context, label);
          return () => labels.delete(context);
        },
      });
      onStop(() => api.canvas.unregisterLayer(LABEL_ID));

      listen(api, onStop, 'combat:turn-started', ({ actorId }) => {
        remember(actorId);
        redraw();
      });
      listen(api, onStop, 'combat:ended', forget);
      listen(api, onStop, 'token:moved', (sceneId, tokenId, position, previous) => {
        // Вошли в мир посреди хода: его начала мы не видели, считаем с этого места.
        const turn = origin ? null : api.combat.getCurrentTurn();
        if (turn) remember(turn.actorId);
        if (origin?.sceneId !== sceneId || origin.tokenId !== tokenId) return;
        if (turn) Object.assign(origin, { x: previous.x, y: previous.y });
        addStop(origin, position);
        redraw(findMoved(sceneId, position));
      });
      listen(api, onStop, 'token:floor-changed', (sceneId, tokenId, floorId) => {
        if (origin?.sceneId !== sceneId || origin.tokenId !== tokenId) return;
        changeFloor(origin, floorId);
        redraw();
      });
      listen(api, onStop, 'token:deleted', (sceneId, tokenId) => {
        if (origin?.sceneId === sceneId && origin.tokenId === tokenId) redraw(null);
      });
    }),
};
