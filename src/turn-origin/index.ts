import type { Feature } from '../shared/featureRunner';
import { listen, withCleanups } from '../shared/scope';
import { trackTokens } from '../shared/tokenContexts';
import type { CanvasLayerContext, PixiGraphics, PixiText, Point } from '../shared/vttg';
import { createLabel, drawLabel, drawOutline, type Trail } from './drawing';
import { createRoute, type Route } from './route';

const ID = 'turn-origin';
const LABEL_ID = 'turn-origin-distance';

/** Чей ход показываем и как он шёл. */
interface Origin {
  sceneId: string;
  tokenId: string;
  size: number;
  route: Route;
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
      const layers = new Map<CanvasLayerContext, PixiGraphics>();
      const labels = new Map<CanvasLayerContext, PixiText>();
      let origin: Origin | null = null;
      const isOrigin = (sceneId: string, tokenId: string) =>
        origin?.sceneId === sceneId && origin.tokenId === tokenId;
      const tokens = trackTokens(api, onStop, 'turn-origin-size', {
        onCreate: ({ sceneId, tokenId }) => {
          if (isOrigin(sceneId, tokenId)) redraw();
        },
        onUpdate: ({ sceneId, tokenId }) => {
          if (isOrigin(sceneId, tokenId)) redraw();
        },
      });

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
        const route = createRoute(token, token.floorId ?? 'base');
        origin = { sceneId: scene.id, tokenId: token.id, size, route };
      }

      /** Путь, если его пора показывать на этой сцене: токен на виду и сдвинулся. */
      function findTrail(sceneId: string, position?: Point): Trail | null {
        if (origin?.sceneId !== sceneId) return null;
        const { tokenId, size, route } = origin;
        const token = findToken(tokenId);
        if (!token || (token.hidden && !api.scene.isGM())) return null;
        const { x, y } = position ?? token;
        const isBack =
          route.stops.length === 0 &&
          x === route.start.x &&
          y === route.start.y &&
          (token.floorId ?? 'base') === route.start.floorId;
        return isBack ? null : { route, size, entity: tokens.get(tokenId)?.getEntity() };
      }

      function redraw(trail = origin && findTrail(origin.sceneId)): void {
        const pick = ({ scene }: CanvasLayerContext) =>
          scene.id === origin?.sceneId ? trail : null;
        layers.forEach((outline, context) => drawOutline(context, outline, pick(context)));
        labels.forEach((label, context) => drawLabel(context, label, pick(context)));
      }

      function forget(): void {
        origin = null;
        redraw();
      }

      api.canvas.registerLayer({
        id: ID,
        level: 'below-tokens',
        floorScope: 'viewed',
        create(context) {
          const outline = new context.pixi.Graphics();
          context.container.addChild(outline);
          layers.set(context, outline);
          const draw = () => drawOutline(context, outline, findTrail(context.scene.id));
          context.onFloorChange(draw);
          draw();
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
          const label = createLabel(context);
          context.container.addChild(label);
          labels.set(context, label);
          const draw = () => drawLabel(context, label, findTrail(context.scene.id));
          context.onFloorChange(draw);
          draw();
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
        if (!origin || !isOrigin(sceneId, tokenId)) return;
        if (turn) origin.route = createRoute(previous, origin.route.start.floorId);
        origin.route.addStop(position, findToken(tokenId)?.floorId ?? 'base');
        redraw(findTrail(sceneId, position));
      });
      listen(api, onStop, 'token:floor-changed', (sceneId, tokenId, floorId) => {
        if (!origin || !isOrigin(sceneId, tokenId)) return;
        origin.route.changeFloor(floorId);
        redraw();
      });
      listen(api, onStop, 'token:deleted', (sceneId, tokenId) => {
        if (isOrigin(sceneId, tokenId)) redraw(null);
      });
    }),
};
