import { h, watch } from 'vue';

import type {
  CanvasLayerContext,
  PixiGraphics,
  TokenDecorationContext,
  TokenDisplayProps,
} from '../shared/vttg';
import type { Feature } from '../shared/featureRunner';
import { createHealthProbe } from '../shared/healthProbe';
import { LOG_TAG } from '../shared/report';
import { listen, withCleanups } from '../shared/scope';
import { areSeen, toEye } from '../shared/sight';
import { trackTokens } from '../shared/tokenContexts';
import { hasOwner } from '../shared/turnOrder';
import { addToToolbar } from '../shared/toolbar';
import ToolbarButton from '../shared/ToolbarButton.vue';
import { colorOf, readKind } from './creature';
import { createFloorStains, type Stain } from './floorStains';
import { createSplat, hash } from './splat';

const DROPLET_OFF = [
  'M12 3.5c3 4 5.5 7 5.5 10.2a5.5 5.5 0 0 1-11 0C6.5 10.5 9 7.5 12 3.5Z',
  'M4 4l16 16',
];
/** Доля здоровья, ниже которой удары проливают кровь. */
const THRESHOLD = 0.5;
const OPACITY = 0.85;

/** Здоровье токена по последним показаниям. */
interface Body {
  entityId: unknown;
  current: number;
  max: number;
  kind: string;
}

interface Layer extends Pick<CanvasLayerContext, 'container' | 'pixi' | 'scene' | 'floorId'> {
  drawn: Map<string, PixiGraphics>;
}

/**
 * Смотрим только на ресурс, который система сама назвала здоровьем: у стресса
 * или усталости малое значение ничего плохого не значит.
 */
function readBody({ entity, resources }: TokenDisplayProps): { body: Body | null } {
  const health = resources?.find((resource) => resource.health);
  if (!health || health.max <= 0) return { body: null };

  const { current, max } = health;
  return { body: { entityId: entity?.id, current, max, kind: readKind(entity) } };
}

/** Рост максимума и смена существа у токена доли здоровья меняют, но это не удар. */
function isWounded(before: Body | undefined, { entityId, current, max }: Body): before is Body {
  if (!before || before.entityId !== entityId) return false;
  return current < before.current && current / max < THRESHOLD;
}

/** Размер пятна — ступенями: точный выдал бы игрокам, сколько здоровья снял удар. */
const STEPS = 4;
const SALT_KEY = 'blood-salt';
const SALT_RECHECK = 3000;
/** Клетка сцены, если в её данных размера нет. */
const DEFAULT_CELL = 50;

/** Чем больше здоровья снял удар, тем больше пятно. */
function createStain(
  { tokenId, getToken, getSize }: TokenDecorationContext,
  before: Body,
  { current, max, kind }: Body,
  salt: string,
): { floorId: string; stain: Stain } | null {
  const token = getToken();
  // Кровь на полу выдала бы игрокам скрытый токен.
  if (!token || token.hidden) return null;

  const size = getSize();
  const x = Math.round(token.x + size / 2);
  const y = Math.round(token.y + size / 2);
  const share = Math.min((before.current - current) / max, 1);
  const damage = Math.ceil(share * STEPS) / STEPS;
  const radius = Math.round(size * (0.7 + 0.5 * damage));
  // Данные этажа видны игрокам. Соль знают только мастера, без неё здоровье не подобрать.
  const seed = hash([salt, tokenId, x, y, before.current, current, max].join('/')).toString(36);
  return { floorId: token.floorId || 'base', stain: { seed, x, y, radius, kind } };
}

/**
 * Пятна крови по образцу Splatter для Foundry: каждый удар, после которого
 * осталось меньше половины здоровья, оставляет на полу пятно. Цвет зависит от
 * типа существа. Пятна лежат, пока мастер не уберёт их кнопкой.
 *
 * За здоровьем следит клиент мастера, остальные только рисуют.
 */
export const blood: Feature = {
  key: 'blood',
  start: (api) =>
    withCleanups((onStop) => {
      const { readings, HealthProbe } = createHealthProbe(readBody);
      const floorStains = createFloorStains(api, repaint);
      onStop(floorStains.stop);
      const layers = new Set<Layer>();
      let tokens: ReadonlyMap<string, TokenDecorationContext> = new Map();
      /** Одна у всех мастеров, иначе каждый положил бы своё пятно. До загрузки — случайная. */
      let salt = `${Math.random()}/${Math.random()}`;
      let known = new Map<string, Body>();

      function paint(layer: Layer): void {
        const stains = floorStains.read(layer.scene.id, layer.floorId ?? 'base');
        const seeds = new Set(stains.map(({ seed }) => seed));
        for (const [seed, graphics] of layer.drawn) {
          if (seeds.has(seed)) continue;
          graphics.destroy();
          layer.drawn.delete(seed);
        }

        for (const { seed, x, y, radius, kind } of stains) {
          if (layer.drawn.has(seed)) continue;
          const color = colorOf(kind);
          const { pool, drops } = createSplat(seed, radius);
          const graphics = new layer.pixi.Graphics();
          graphics.poly(pool.map((value, index) => value + (index % 2 ? y : x))).fill({ color });
          for (const drop of drops) {
            graphics.circle(x + drop.x, y + drop.y, drop.radius).fill({ color });
          }
          graphics.alpha = OPACITY;
          layer.container.addChild(graphics);
          layer.drawn.set(seed, graphics);
        }
      }

      function repaint(sceneId: string): void {
        for (const layer of layers) if (layer.scene.id === sceneId) paint(layer);
      }

      async function loadSalt(): Promise<void> {
        try {
          if ((await api.storage.get(SALT_KEY)) == null) {
            await api.storage.set(SALT_KEY, salt);
            // Второй мастер мог записать свою одновременно с нами: сверимся ещё раз.
            const timer = setTimeout(() => void loadSalt(), SALT_RECHECK);
            onStop(() => clearTimeout(timer));
          }
          salt = String(await api.storage.get(SALT_KEY));
        } catch (error) {
          console.error(`${LOG_TAG} Пятна крови у мастеров могут двоиться`, error);
        }
      }

      /** Пятно лежит в открытых данных этажа, поэтому удар, которого игроки не видят, следа не оставляет. */
      function isWitnessed(context: TokenDecorationContext, { x, y }: Stain): boolean {
        const { sceneId, getToken } = context;
        const scene = api.scene.getCurrentScene();
        if (scene?.id !== sceneId) return false;
        const cellSize = scene.gridSettings?.cellSize || DEFAULT_CELL;
        if (!scene.visionSettings?.playerVisionEnabled) return true;
        const floorId = getToken()?.floorId || 'base';
        const viewers = [...tokens.values()].flatMap((viewer) => {
          const entity = viewer.getEntity();
          const isHere = (viewer.getToken()?.floorId || 'base') === floorId;
          return entity && hasOwner(entity) && isHere ? (toEye(api, viewer) ?? []) : [];
        });
        const z = toEye(api, context)?.z;
        return z !== undefined && areSeen(api, [{ x, y, z }], viewers, cellSize)[0] === true;
      }

      /** Сравнивает здоровье с прошлым. Первое показание токена — только точка отсчёта. */
      function checkWounds(): void {
        const previous = known;
        known = new Map();
        const spilled = new Map<string, { sceneId: string; floorId: string; stains: Stain[] }>();

        for (const [tokenId, { body }] of readings) {
          if (!body) continue;
          known.set(tokenId, body);

          const before = previous.get(tokenId);
          const context = tokens.get(tokenId);
          const result =
            context && isWounded(before, body) && createStain(context, before, body, salt);
          if (!result || !isWitnessed(context, result.stain)) continue;

          const { sceneId } = context;
          const { floorId, stain } = result;
          const key = `${sceneId}/${floorId}`;
          const floor = spilled.get(key) ?? { sceneId, floorId, stains: [] };
          floor.stains.push(stain);
          spilled.set(key, floor);
        }

        for (const { sceneId, floorId, stains } of spilled.values()) {
          void floorStains.add(sceneId, floorId, stains);
        }
      }

      async function clear(): Promise<void> {
        const scene = api.scene.getCurrentScene();
        if (!scene || (await floorStains.clear(scene.id))) return;
        api.notifications.error(
          'Пятна крови убраны не со всех этажей',
          'Сервер не ответил или отказал. Попробуйте ещё раз',
        );
      }

      listen(api, onStop, 'floors:changed', repaint);

      api.canvas.registerLayer({
        id: 'blood',
        level: 'below-tokens',
        floorScope: 'per-floor',
        create({ container, pixi, scene, floorId }) {
          const layer: Layer = { container, pixi, scene, floorId, drawn: new Map() };
          layers.add(layer);
          paint(layer);
          return () => layers.delete(layer);
        },
      });
      onStop(() => api.canvas.unregisterLayer('blood'));

      // Игроку хватает рисунка: за здоровьем следит мастер.
      if (!api.scene.isGM()) return;

      onStop(watch(() => [...readings], checkWounds));

      void loadSalt();
      tokens = trackTokens(api, onStop, 'blood-place');

      api.canvas.registerTokenDisplay({
        id: 'blood-health',
        component: HealthProbe,
        placement: 'append',
      });
      onStop(() => api.canvas.unregisterTokenDisplay('blood-health'));

      const label = 'Убрать пятна крови со сцены';
      const render = () =>
        h(ToolbarButton, { label, paths: DROPLET_OFF, onPress: () => void clear() });
      onStop(addToToolbar(api, { id: 'blood', order: 10, component: { render } }));
    }),
};
