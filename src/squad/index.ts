import { reactive, shallowRef, watch } from 'vue';

import type { Box } from '../shared/places';
import { addToOverlay } from '../shared/sceneOverlay';
import type { Feature } from '../shared/featureRunner';
import { reportFailure } from '../shared/report';
import { withCleanups } from '../shared/scope';
import type { CanvasGrid, PixiGraphics, Point, SceneToken, ToolContext } from '../shared/vttg';
import { trackTokenSizes } from '../shared/tokenSizes';
import { type Creature, findCreature, listCreatureNames } from '../shared/worldStore';
import { createScatter, movePoint, planSquad, toCenter } from './aim';
import { createChoice, type SquadChoice } from './choice';
import { joinCombat } from './combat';
import { findNextNumber, toBaseName } from './names';
import SquadBar from './SquadBar.vue';

const MENU_ITEM = 'squad';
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

/** Сколько помнить место отряда, пока его токены не появятся в сцене. */
const RECENT_TIME = 10_000;

interface Recent {
  sceneId: string;
  floorId: string;
  boxes: readonly Box[];
  names: string[];
  until: number;
}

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

/**
 * Пункт «Поставить отряд» в меню существа: копии встают врассыпную там, где щёлкнули.
 * У каждой свой номер, свои хиты и своя инициатива.
 */
export const squad: Feature = {
  key: 'squad',
  start: (api) =>
    withCleanups((onStop) => {
      if (!api.scene.isGM()) return;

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

      let cancel: (() => void) | null = null;
      onStop(() => cancel?.());
      const stopping = new AbortController();
      onStop(() => stopping.abort());
      /** Отряды ставим по очереди: номера второго зависят от имён первого. */
      let placing: Promise<void> = Promise.resolve();
      /** Своя очередь у боя: он ждёт сервера и не должен задерживать следующий отряд. */
      let joining: Promise<void> = Promise.resolve();
      /** Только что занятые места и имена: в данных сцены они появляются не сразу. */
      let recent: Recent[] = [];
      const listRecent = (sceneId: string) => {
        recent = recent.filter(({ until }) => until > Date.now());
        return recent.filter((it) => it.sceneId === sceneId);
      };

      function rollHitPoints(formula: string | undefined): number | undefined {
        if (!formula) return undefined;
        try {
          const total = api.dice.parseAndRoll(formula)?.total;
          return typeof total === 'number' && Number.isFinite(total)
            ? Math.max(1, Math.round(total))
            : undefined;
        } catch {
          // Формулу в листе пишет человек. Не разобрали — остаются хиты из листа.
          return undefined;
        }
      }

      /** Имена тех, кто уже на сцене или в бою. */
      function listTakenNames(sceneId: string): string[] {
        const scene = api.scene.getCurrentScene();
        const tokens = scene?.id === sceneId ? scene.tokens : [];
        const fighters = api.combat.getEncounter()?.entries.map(({ actorName }) => actorName) ?? [];
        return [
          ...listCreatureNames(tokens.flatMap(({ actorId }) => actorId ?? [])),
          ...fighters,
          ...listRecent(sceneId).flatMap(({ names }) => names),
        ];
      }

      /** Даёт копиям имена с номерами. До боя: он запоминает имя, с которым существо в него попало. */
      function nameCopies(baseName: string, creatureIds: readonly string[], spot: Recent): void {
        if (!baseName) return;
        const first = findNextNumber(baseName, listTakenNames(spot.sceneId));
        let failure: unknown;
        creatureIds.forEach((id, index) => {
          const name = `${baseName} ${first + index}`;
          try {
            api.creatures.update(id, { name });
            spot.names.push(name);
          } catch (error) {
            failure ??= error;
          }
        });
        if (failure) reportFailure(api, 'Не все в отряде получили номера', failure);
      }

      /** `count` — сколько просили: мест на карте могло найтись меньше. */
      async function place(
        creature: Creature,
        spot: Recent,
        { count, isHidden }: Pick<SquadChoice, 'count' | 'isHidden'>,
      ): Promise<string[]> {
        const results = await Promise.allSettled(
          spot.boxes.map((box) =>
            api.tokens.placeCopy(spot.sceneId, {
              creatureId: creature.id,
              ...toCenter(box),
              floorId: spot.floorId,
              hidden: isHidden,
              // Места уже посчитаны по сетке.
              snap: false,
              // Без формулы — полные хиты: образец в списке может быть ранен.
              resourceOverride: rollHitPoints(creature.formula) ?? creature.maxHitPoints,
            }),
          ),
        );
        const placed = results.flatMap((it) =>
          it.status === 'fulfilled' ? it.value.creatureId : [],
        );
        const failure = results.find((it) => it.status === 'rejected');
        const summary = `Поставлено ${placed.length} из ${count}`;
        if (failure) reportFailure(api, summary, failure.reason);
        else if (placed.length < count) {
          api.notifications.warning('Не всем хватило места', summary);
        }
        nameCopies(toBaseName(creature.name), placed, spot);
        return placed;
      }

      async function join(creatureIds: string[]): Promise<void> {
        if (stopping.signal.aborted || creatureIds.length === 0) return;
        const left = await joinCombat(api, creatureIds, stopping.signal);
        if (left > 0) {
          api.notifications.warning(
            'Не весь отряд в бою',
            `Без инициативы: ${left} из ${creatureIds.length}`,
          );
        }
      }

      function startAiming(creature: Creature): void {
        cancel?.();
        const scene = api.scene.getCurrentScene();
        if (!scene) {
          api.notifications.info('Сначала откройте сцену');
          return;
        }
        const sceneId = scene.id;
        const choice = reactive(createChoice());
        const scatter = createScatter();
        let aim: Aim | null = null;
        /** Скольким нашлось место под мышью. `null` — мышь ещё не на карте. */
        const fitting = shallowRef<number | null>(null);

        function listTaken(tokens: readonly SceneToken[], floorId: string): Box[] {
          return [
            ...tokens
              .filter((it) => (it.floorId ?? 'base') === floorId)
              .map(({ id, x, y }) => ({ x, y, size: sizes.getSize(id) })),
            ...listRecent(sceneId).flatMap((it) => (it.floorId === floorId ? it.boxes : [])),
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
          const { count, isHidden, isFighting } = choice;
          finish();
          const { floorId } = target;
          const spot = { sceneId, floorId, boxes, names: [], until: Date.now() + RECENT_TIME };
          recent.push(spot);
          placing = placing
            .then(async () => {
              if (stopping.signal.aborted) return;
              const placed = await place(creature, spot, { count, isHidden });
              if (!isFighting) return;
              joining = joining
                .then(() => join(placed))
                .catch((error: unknown) =>
                  reportFailure(api, 'Отряд на карте, но в бой не попал', error),
                );
            })
            .catch((error: unknown) => reportFailure(api, 'Не удалось поставить отряд', error));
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

      api.contextMenu.register({
        id: MENU_ITEM,
        target: 'creature',
        label: 'Поставить отряд',
        icon: 'tabler:circles',
        gmOnly: true,
        onSelect: ({ entityId }) => startAiming(findCreature(entityId)),
      });
      onStop(() => api.contextMenu.unregister(MENU_ITEM));
    }),
};
