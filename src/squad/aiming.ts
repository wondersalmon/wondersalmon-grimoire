import { reactive, shallowRef, watch } from 'vue';

import type { Box } from '../shared/places';
import { addToOverlay } from '../shared/sceneOverlay';
import { tabMemory } from '../shared/tabMemory';
import { trackTokenSizes } from '../shared/tokenSizes';
import type {
  CanvasGrid,
  ModuleApi,
  PixiGraphics,
  Point,
  SceneToken,
  ToolContext,
} from '../shared/vttg';
import type { Creature } from '../shared/worldStore';
import { createScatter, movePoint, planSquad, toCenter } from './aim';
import { createChoice, readCount } from './choice';
import { toBaseName } from './names';
import type { Placing } from './placing';
import SquadBar from './SquadBar.vue';

const TOOL = 'squad';
const LAYER = 'squad-ghosts';
const ACCENT = 0xff8a70;

/** Стрелки двигают прицел на клетку. */
const STEPS: Readonly<Record<string, Point>> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

/** Под мышью: где она, на какой сетке и этаже. */
interface Aim {
  point: Point;
  grid: CanvasGrid;
  floorId: string;
}

function describeHitPoints({ formula, maxHitPoints }: Creature): string {
  if (formula) return `хиты ${formula.replace(/[dд]/gi, 'к')} каждому`;
  return maxHitPoints ? `хиты ${maxHitPoints}: в листе нет формулы` : '';
}

/** Прицел: плашка с выбором, рисунок будущих мест и инструмент, который их принимает. */
export function createAiming(
  api: ModuleApi,
  onStop: (cleanup: () => void) => void,
  placing: Placing,
): (creature: Creature) => void {
  const sizes = trackTokenSizes(api, 'squad-size');
  onStop(sizes.stop);

  let ghosts: PixiGraphics | null = null;
  api.canvas.registerLayer({
    id: LAYER,
    level: 'above-fog',
    floorScope: 'viewed',
    create({ container, pixi }) {
      const graphics = new pixi.Graphics();
      container.addChild(graphics);
      ghosts = graphics;
      return () => {
        if (ghosts === graphics) ghosts = null;
      };
    },
  });
  onStop(() => api.canvas.unregisterLayer(LAYER));

  const countKey = `${api.moduleId}:squad-count`;
  const fightKey = `${api.moduleId}:squad-fight`;
  let cancel: (() => void) | null = null;
  onStop(() => cancel?.());

  function startAiming(creature: Creature): void {
    cancel?.();
    const scene = api.scene.getCurrentScene();
    if (!scene) {
      api.notifications.info('Сначала откройте сцену');
      return;
    }
    const sceneId = scene.id;
    // Засаду расставляют и до боя: сам собой он начаться не должен.
    const isUnderway = api.combat.getEncounter()?.isActive === true;
    const choice = reactive(
      createChoice(
        readCount(tabMemory.load(countKey)),
        isUnderway || tabMemory.load(fightKey) !== null,
      ),
    );
    const scatter = createScatter();
    let aim: Aim | null = null;
    /** Скольким нашлось место под мышью. `null` — мышь ещё не на карте. */
    const fitting = shallowRef<number | null>(null);

    function listTaken(tokens: readonly SceneToken[], floorId: string): Box[] {
      return [
        ...tokens
          .filter((it) => (it.floorId ?? 'base') === floorId)
          .map(({ id, x, y }) => ({ x, y, size: sizes.getSize(id) })),
        ...placing.listRecentBoxes(sceneId, floorId),
      ];
    }

    /** Всё, от чего зависят места, кроме выбора на плашке: за ним следит `watch`. */
    function describePlan({ point, grid, floorId }: Aim): string {
      const current = api.scene.getCurrentScene();
      if (current?.id !== sceneId) return '';
      const cell = grid.cellCenter(grid.cellAtPoint(point.x, point.y));
      const taken = listTaken(current.tokens, floorId).map(({ x, y, size }) => [x, y, size]);
      return JSON.stringify([floorId, cell.x, cell.y, current.width, current.height, taken]);
    }

    function plan({ point, grid, floorId }: Aim) {
      const current = api.scene.getCurrentScene();
      if (current?.id !== sceneId) return [];
      return planSquad({
        point,
        grid,
        count: choice.count,
        scale: creature.scale,
        scatter,
        taken: listTaken(current.tokens, floorId),
        bounds: { width: current.width ?? Infinity, height: current.height ?? Infinity },
      });
    }

    /** Что и на каком слое нарисовано: слой VTTG может пересоздать. */
    let drawn: { plan: string; ghosts: PixiGraphics | null } | null = null;

    function draw(): void {
      drawn = aim && { plan: describePlan(aim), ghosts };
      const boxes = aim ? plan(aim) : [];
      fitting.value = aim && boxes.length;
      if (!ghosts || ghosts.destroyed) return;
      ghosts.clear();
      const span = Math.max(1, Math.ceil(creature.scale));
      for (const box of boxes) {
        const { x, y } = toCenter(box);
        const radius = ((box.size / span) * creature.scale) / 2 - 2;
        ghosts
          .circle(x, y, radius)
          .fill({ color: ACCENT, alpha: choice.isHidden ? 0.12 : 0.35 })
          .stroke({ color: ACCENT, width: 2, alpha: 0.9 });
      }
    }

    const stopWatching = watch(choice, draw);
    const hideBar = addToOverlay(api, {
      id: 'squad',
      order: 100,
      component: SquadBar,
      props: {
        name: toBaseName(creature.name) || 'Отряд',
        hitPointsNote: describeHitPoints(creature),
        choice,
        fitting,
        onCancel: () => finish(),
      },
    });

    function finish(): void {
      // Снятый инструмент сам сообщает, что его закрыли.
      if (cancel !== finish) return;
      cancel = null;
      aim = null;
      draw();
      stopWatching();
      hideBar();
      api.canvas.unregisterTool(TOOL);
    }
    cancel = finish;

    function settle(target: Aim): void {
      const boxes = plan(target);
      if (boxes.length === 0) {
        api.notifications.warning('Здесь нет места', 'Выберите свободное место на карте');
        return;
      }
      const chosen = { ...choice };
      tabMemory.save(countKey, String(chosen.count));
      // Во время боя «В бой» включено само, о выборе мастера вне боя это не говорит.
      if (!isUnderway) {
        if (chosen.isFighting) tabMemory.save(fightKey, '1');
        else tabMemory.forget(fightKey);
      }
      finish();
      placing.put(creature, { sceneId, floorId: target.floorId, boxes }, chosen);
    }

    const aimAt = (point: Point, { grid, getViewedFloorId }: ToolContext): Aim => ({
      point,
      grid,
      floorId: getViewedFloorId(),
    });

    // Кнопка инструмента нужна, только пока отряд ставят.
    api.canvas.registerTool({
      id: TOOL,
      label: 'Поставить отряд',
      icon: 'tabler:circles',
      hint: 'Щелчок или Enter ставит отряд, стрелки двигают прицел, Escape отменяет',
      gmOnly: true,
      cursor: 'crosshair',
      onPointerMove({ worldX, worldY }, context) {
        aim = aimAt({ x: worldX, y: worldY }, context);
        // Подбор мест дорогой, а внутри клетки они обычно те же.
        if (drawn?.ghosts !== ghosts || drawn.plan !== describePlan(aim)) draw();
      },
      onPointerDown({ worldX, worldY, button }, context) {
        if (button === 0) settle(aimAt({ x: worldX, y: worldY }, context));
      },
      onKeyDown({ key, ctrlKey, altKey, metaKey }, context) {
        if (ctrlKey || altKey || metaKey) return false;
        if (key === 'Enter' && aim) {
          settle(aimAt(aim.point, context));
          return true;
        }
        const step = STEPS[key];
        if (!step && key !== 'Enter') return false;
        const { width = 0, height = 0 } = api.scene.getCurrentScene() ?? {};
        // Мышь ещё не была на карте: начинаем с её середины.
        const point =
          aim && step
            ? movePoint(aim.point, step, context.grid, { width, height })
            : { x: width / 2, y: height / 2 };
        aim = aimAt(point, context);
        draw();
        return true;
      },
      onDeactivate: finish,
    });
    api.canvas.activateTool(TOOL);
  }

  return startAiming;
}
