import type { Feature } from '../shared/featureRunner';
import { withCleanups } from '../shared/scope';
import type {
  CanvasLayerContext,
  GridSettings,
  PixiGraphics,
  PixiText,
  Point,
  TokenDecorationContext,
} from '../shared/vttg';
import { colorPath, describePath, readSpeed } from './path';

const ID = 'turn-origin';
const LABEL_ID = 'turn-origin-distance';
const COLOR = 0xff8a70;
/** Подпись: доля клетки и отступ над токеном в пикселях. */
const LABEL = { size: 0.32, gap: 8 };

interface Stop extends Point {
  floorId: string;
}

/** Дальше линия всё равно нечитаема. */
const MAX_STOPS = 100;
/** Смена этажа за столько миллисекунд после остановки — часть того же перемещения. */
const SAME_MOVE = 500;

interface Origin {
  sceneId: string;
  tokenId: string;
  floorId: string;
  x: number;
  y: number;
  size: number;
  /** Остановки за ход: левый верхний угол и этаж. */
  stops: Stop[];
}

/**
 * Контур на месте, где токен начал ход, линия через его остановки и пройденное
 * расстояние над ним самим. Видны, пока он стоит не там. VTTG сообщает только начало и конец перемещения, поэтому обход угла
 * одним перетаскиванием выглядит прямой.
 */
export const turnOrigin: Feature = {
  key: ID,
  start: (api) =>
    withCleanups((onStop) => {
      const tokens = new Map<string, TokenDecorationContext>();
      const layers = new Map<CanvasLayerContext, PixiGraphics>();
      const labels = new Map<CanvasLayerContext, PixiText>();
      let origin: Origin | null = null;
      let stoppedAt = 0;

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
        origin = { sceneId: scene.id, tokenId, floorId, x, y, size, stops: [] };
      }

      function addStop(sceneId: string, tokenId: string, { x, y }: Point): void {
        if (origin?.sceneId !== sceneId || origin.tokenId !== tokenId) return;
        const { stops } = origin;
        const floorId = findToken(tokenId)?.floorId ?? 'base';
        const isAt = (place: Stop | undefined) =>
          place?.x === x && place.y === y && place.floorId === floorId;

        if (isAt(origin)) stops.length = 0;
        else if (isAt(stops.at(-1))) return;
        // Шаг назад или Ctrl+Z: линия укорачивается, а не идёт туда и обратно.
        else if (isAt(stops.at(-2))) stops.pop();
        else if (stops.length < MAX_STOPS) stops.push({ x, y, floorId });
        stoppedAt = Date.now();
      }

      /**
       * `token:moved` приходит раньше, чем меняются данные сцены, поэтому этаж остановки
       * уточняем здесь. Токен сменил этаж на месте — это ещё одна остановка.
       */
      function changeFloor(sceneId: string, tokenId: string, floorId: string): void {
        if (origin?.sceneId !== sceneId || origin.tokenId !== tokenId) return;
        const { stops } = origin;
        const last = stops.at(-1);
        const { x, y, floorId: from } = last ?? origin;
        if (from === floorId) return;
        if (last && Date.now() - stoppedAt < SAME_MOVE) last.floorId = floorId;
        else if (stops.length < MAX_STOPS) stops.push({ x, y, floorId });

        // Вернулся туда, откуда пришёл: как и в `addStop`, линия укорачивается.
        const isHere = (place: Stop | undefined) =>
          place?.x === x && place.y === y && place.floorId === floorId;
        if (isHere(origin)) stops.length = 0;
        else if (isHere(stops.at(-3))) stops.length -= 2;
      }

      /**
       * Линия по остановкам. Участки на других этажах не рисуем, но в длину они входят.
       * Скорость известна не всегда: игроку чужих данных VTTG может не дать.
       */
      function drawPath(
        outline: PixiGraphics,
        { size, stops, tokenId, ...start }: Origin,
        grid: GridSettings | undefined,
      ): void {
        const speed = readSpeed(tokens.get(tokenId)?.getEntity(), grid);
        const cellSize = grid?.cellSize ?? 0;
        const middle = size / 2;
        const places: Stop[] = [start, ...stops];
        const isHere = ({ floorId }: Stop) => floorId === start.floorId;
        const legs = speed && cellSize ? colorPath(places, speed, cellSize) : null;

        places.slice(1).forEach((to, index) => {
          const from = places[index]!;
          if (!isHere(from) || !isHere(to)) return;
          const parts = legs?.[index] ?? [{ from, to, color: COLOR }];
          for (const part of parts) {
            const ends = [part.from, part.to].flatMap(({ x, y }) => [x + middle, y + middle]);
            outline.poly(ends, false).stroke({ color: part.color, width: 3, alpha: 0.7 });
          }
          outline
            .circle(to.x + middle, to.y + middle, 5)
            .fill({ color: parts.at(-1)!.color, alpha: 0.9 });
        });
      }

      /** Начало хода, если его пора показывать на этой сцене: токен на виду и сдвинулся. */
      function findMoved(sceneId: string): Origin | null {
        if (origin?.sceneId !== sceneId) return null;
        const token = findToken(origin.tokenId);
        const { x, y, floorId } = origin;
        if (!token || (token.hidden && !api.scene.isGM())) return null;
        const isBack = token.x === x && token.y === y && (token.floorId ?? 'base') === floorId;
        return isBack ? null : origin;
      }

      function draw({ scene, grid, getViewedFloor }: CanvasLayerContext, outline: PixiGraphics): void {
        outline.clear();
        const moved = findMoved(scene.id);
        if (moved?.floorId !== getViewedFloor().id) return;

        const { x, y, size } = moved;
        outline
          .roundRect(x + 3, y + 3, size - 6, size - 6, size / 6)
          .fill({ color: COLOR, alpha: 0.12 })
          .stroke({ color: COLOR, width: 3, alpha: 0.8 });
        drawPath(outline, moved, grid.settings);
      }

      /** Подпись стоит там, куда токен пришёл: этаж может быть не тот, где контур. */
      function drawLabel(
        { scene, grid: { settings }, getViewedFloor }: CanvasLayerContext,
        label: PixiText,
      ): void {
        label.visible = false;
        const moved = findMoved(scene.id);
        const last = moved?.stops.at(-1);
        if (!moved || last?.floorId !== getViewedFloor().id) return;

        const speed = readSpeed(tokens.get(moved.tokenId)?.getEntity(), settings);
        const path = describePath([moved, ...moved.stops], speed, settings);
        if (!path) return;
        label.text = path.text;
        label.style.fill = path.color ?? 0xffffff;
        label.style.fontSize = Math.max(12, Math.round((settings?.cellSize ?? 0) * LABEL.size));
        label.position.set(last.x + moved.size / 2, last.y - LABEL.gap);
        label.visible = true;
      }

      function redraw(): void {
        layers.forEach((outline, context) => draw(context, outline));
        labels.forEach((label, context) => drawLabel(context, label));
      }

      function forget(): void {
        origin = null;
        redraw();
      }

      api.canvas.registerTokenDecoration({
        id: 'turn-origin-size',
        create(context) {
          tokens.set(context.tokenId, context);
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

      const hookIds = [
        api.hooks.on('combat:turn-started', ({ actorId }) => {
          remember(actorId);
          redraw();
        }),
        api.hooks.on('combat:ended', forget),
        api.hooks.on('token:moved', (sceneId, tokenId, position) => {
          addStop(sceneId, tokenId, position);
          redraw();
        }),
        api.hooks.on('token:floor-changed', (sceneId, tokenId, floorId) => {
          changeFloor(sceneId, tokenId, floorId);
          redraw();
        }),
        api.hooks.on('token:deleted', redraw),
      ];
      onStop(() => hookIds.forEach((hookId) => api.hooks.off(hookId)));
    }),
};
