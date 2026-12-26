import type { Feature } from '../shared/featureRunner';
import { withCleanups } from '../shared/scope';
import type {
  CanvasLayerContext,
  ModuleApi,
  PixiGraphics,
  PixiNode,
  Point,
  SceneToken,
  TokenDecorationContext,
  WorldEntity,
} from '../shared/vttg';
import { hasOwner } from '../turnOrder';
import { drawGhost } from './drawing';
import { type Clock, createGhostMemory, type Place } from './memory';
import { findExit, findObstacles } from './sight';

const ID = 'ghosts';
const GONE = 'ghosts:gone';
const EXIT = 'ghosts:exit';
const SAMPLE_MS = 100;

/**
 * Клиент мастера знает о врагах то, чего не знает игрок.
 *
 * Скрытый или удалённый токен игрок не отличает от ушедшего за стену: сервер
 * просто перестаёт его присылать. Отличает мастер и сообщает, кого забыть.
 */
function helpPlayers(api: ModuleApi, onStop: (cleanup: () => void) => void): void {
  const hidden = new Map<string, boolean>();
  const tokens = new Map<string, TokenDecorationContext>();
  const announce = (tokenId: string) => api.socket.emit(GONE, { tokenId });

  function check({ tokenId, getToken }: TokenDecorationContext): void {
    const token = getToken();
    if (!token) return;
    const isHidden = token.hidden === true;
    if (isHidden && hidden.get(tokenId) === false) announce(tokenId);
    hidden.set(tokenId, isHidden);
  }

  /**
   * Ушёл за стену — игроку приходит только пропажа токена, без направления. Поэтому
   * каждому игроку мастер считает, где враг скрылся от его персонажей. Конец пути не
   * посылаем. VTTG сообщает только начало и конец, поэтому путь считаем прямым.
   */
  function announceExit(sceneId: string, tokenId: string, to: Point, from: Point): void {
    const scene = api.scene.getCurrentScene();
    const mover = tokens.get(tokenId);
    const token = mover?.getToken();
    const entity = mover?.getEntity();
    const cellSize = scene?.gridSettings?.cellSize;
    if (scene?.id !== sceneId || !cellSize || !mover || !token || !entity) return;
    if (token.hidden || !isEnemy(token, entity)) return;

    const { floorId = 'base' } = token;
    const viewers = new Map<string, Point[]>();
    for (const context of tokens.values()) {
      const place = context.getToken();
      if (context.sceneId !== sceneId || !place || (place.floorId ?? 'base') !== floorId) continue;
      const half = context.getSize() / 2;
      const eye = { x: place.x + half, y: place.y + half };
      for (const userId of context.getEntity()?.ownerIds ?? []) {
        if (userId) viewers.set(userId, [...(viewers.get(userId) ?? []), eye]);
      }
    }

    const half = mover.getSize() / 2;
    const middle = ({ x, y }: Point) => ({ x: x + half, y: y + half });
    const obstacles = findObstacles(scene.drawings, floorId);
    viewers.forEach((eyes, userId) => {
      const exit = findExit(middle(from), middle(to), eyes, obstacles, cellSize);
      if (!exit) return;
      const place = { x: Math.round(exit.x - half), y: Math.round(exit.y - half) };
      api.socket.emit(EXIT, { tokenId, ...place }, { to: [userId] });
    });
  }

  api.canvas.registerTokenDecoration({
    id: ID,
    create(context) {
      tokens.set(context.tokenId, context);
      check(context);
      return () => {
        if (tokens.get(context.tokenId) === context) tokens.delete(context.tokenId);
      };
    },
    update: check,
  });
  onStop(() => api.canvas.unregisterTokenDecoration(ID));

  const hookIds = [
    api.hooks.on('token:moved', announceExit),
    api.hooks.on('token:deleted', (_sceneId, tokenId) => {
      // О скрытии уже сообщили, а скрытый с самого начала токен игроки не видели.
      if (!hidden.get(tokenId)) announce(tokenId);
      hidden.delete(tokenId);
    }),
  ];
  onStop(() => hookIds.forEach((hookId) => api.hooks.off(hookId)));
}

/** Все, кроме персонажей игроков и дружественных существ. */
function isEnemy(token: SceneToken, entity: WorldEntity): boolean {
  if (hasOwner(entity)) return false;
  return (token.disposition ?? entity.token?.disposition) !== 'friendly';
}

/** Виден ли токен на сцене. `null` — сцена его ещё не нарисовала. */
function isDrawn({ container }: TokenDecorationContext): boolean | null {
  if (!container.parent) return null;
  for (let node: PixiNode | null = container; node; node = node.parent) {
    if (!node.visible) return false;
  }
  return true;
}

function showGhosts(api: ModuleApi, onStop: (cleanup: () => void) => void): void {
  const memory = createGhostMemory();
  const tokens = new Map<string, TokenDecorationContext>();
  const layers = new Map<CanvasLayerContext, PixiGraphics>();
  let sceneId: string | null = null;
  let drawn = '';

  function draw({ scene, getViewedFloor }: CanvasLayerContext, graphics: PixiGraphics): void {
    graphics.clear();
    if (scene.id !== sceneId) return;
    const floorId = getViewedFloor().id;
    for (const ghost of memory.getGhosts()) {
      if (ghost.floorId === floorId) drawGhost(graphics, ghost);
    }
  }

  function redraw(): void {
    const next = JSON.stringify(memory.getGhosts());
    if (next === drawn) return;
    drawn = next;
    layers.forEach((graphics, context) => draw(context, graphics));
  }

  function readClock(): Clock {
    const encounter = api.combat.getEncounter();
    const fight = encounter?.isActive ? { id: encounter.id, round: encounter.round } : null;
    return { time: Date.now(), fight };
  }

  function sample(): void {
    // На скрытой вкладке кадры не идут, и токен числится там, где его уже не видно.
    if (document.hidden) return;

    const scene = api.scene.getCurrentScene();
    if (scene?.id !== sceneId) {
      memory.clear();
      sceneId = scene?.id ?? null;
    }

    const visible = new Map<string, Place>();
    const unknown = new Set<string>();
    for (const token of scene?.tokens ?? []) {
      const { id, floorId = 'base' } = token;
      const context = tokens.get(id);
      const isVisible = context ? isDrawn(context) : null;
      if (isVisible === false) continue;
      const entity = context?.getEntity();
      if (!context || isVisible === null || !entity) {
        unknown.add(id);
        continue;
      }
      if (!isEnemy(token, entity)) {
        memory.forget(id);
        continue;
      }
      const { x, y } = context.container.parent!;
      visible.set(id, { x, y, size: context.getSize(), floorId });
    }
    memory.observe(visible, (tokenId) => unknown.has(tokenId), readClock());
    redraw();
  }

  api.canvas.registerTokenDecoration({
    id: ID,
    create(context) {
      tokens.set(context.tokenId, context);
      return () => {
        if (tokens.get(context.tokenId) === context) tokens.delete(context.tokenId);
      };
    },
  });
  onStop(() => api.canvas.unregisterTokenDecoration(ID));

  api.canvas.registerLayer({
    id: ID,
    level: 'above-fog',
    floorScope: 'viewed',
    create(context) {
      const graphics = new context.pixi.Graphics();
      context.container.addChild(graphics);
      layers.set(context, graphics);
      context.onFloorChange(() => draw(context, graphics));
      draw(context, graphics);
      return () => layers.delete(context);
    },
  });
  onStop(() => api.canvas.unregisterLayer(ID));

  onStop(
    api.socket.on(GONE, (payload) => {
      const tokenId = (payload as { tokenId?: unknown } | null)?.tokenId;
      if (typeof tokenId !== 'string') return;
      memory.forget(tokenId);
      redraw();
    }),
  );

  onStop(
    api.socket.on(EXIT, (payload) => {
      const { tokenId, x, y } = (payload ?? {}) as Record<string, unknown>;
      if (typeof tokenId !== 'string' || !Number.isFinite(x) || !Number.isFinite(y)) return;
      memory.setExit(tokenId, { x: x as number, y: y as number }, Date.now());
      redraw();
    }),
  );

  const hookId = api.hooks.on('combat:ended', () => {
    memory.clearGhosts();
    redraw();
  });
  onStop(() => api.hooks.off(hookId));

  const timer = setInterval(sample, SAMPLE_MS);
  onStop(() => clearInterval(timer));
}

/**
 * «Призраки врагов»: там, где враг скрылся с глаз игрока, остаётся призрак. У
 * каждого игрока призраки свои, мастер видит всех и так.
 */
export const ghosts: Feature = {
  key: ID,
  start: (api) =>
    withCleanups((onStop) => (api.scene.isGM() ? helpPlayers : showGhosts)(api, onStop)),
};
