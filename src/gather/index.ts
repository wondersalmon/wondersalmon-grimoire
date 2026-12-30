import type { Feature } from '../shared/featureRunner';
import { isCarriedBy } from '../shared/carried';
import { reportFailure } from '../shared/report';
import { withCleanups } from '../shared/scope';
import type { CanvasLayerContext } from '../shared/vttg';
import { trackSelection } from '../shared/selection';
import { markTeleport } from '../shared/teleports';
import { trackTokenSizes } from '../shared/tokenSizes';
import { findPlaces } from '../shared/places';

/**
 * Пункт мастера в меню карты «Собрать выделенных сюда»: токены встают рядом на
 * свободные клетки. Переносит сквозь стены, поэтому игрокам недоступно.
 */
export const gather: Feature = {
  key: 'gather',
  start: (api) =>
    withCleanups((onStop) => {
      if (!api.scene.isGM()) return;

      const selection = trackSelection(api);
      onStop(selection.stop);
      const sizes = trackTokenSizes(api, 'gather-size');
      onStop(sizes.stop);

      /** Слой ничего не рисует: сетку и этаж на экране VTTG отдаёт только слоям. */
      let layer: CanvasLayerContext | null = null;
      api.canvas.registerLayer({
        id: 'gather-grid',
        level: 'below-tokens',
        floorScope: 'viewed',
        create(context) {
          layer = context;
          return () => {
            if (layer === context) layer = null;
          };
        },
      });
      onStop(() => api.canvas.unregisterLayer('gather-grid'));

      function gatherAt(sceneId: string, x: number, y: number): void {
        const scene = api.scene.getCurrentScene();
        const selected = selection.getTokens();
        const selectedIds = new Set(selected.map(({ id }) => id));
        // Пассажир приедет на своём носителе, а отдельный перенос его бы ссадил.
        const tokens = selected.filter((it) => !isCarriedBy(it, selectedIds, scene?.tokens ?? []));
        if (!scene || scene.id !== sceneId || !layer || tokens.length === 0) return;

        const { grid, getViewedFloor } = layer;
        const floorId = getViewedFloor().id;
        const places = findPlaces({
          point: { x, y },
          sizes: tokens.map(({ id }) => sizes.getSize(id)),
          taken: scene.tokens
            .filter((it) => !selectedIds.has(it.id) && (it.floorId ?? 'base') === floorId)
            .map((it) => ({ x: it.x, y: it.y, size: sizes.getSize(it.id) })),
          cellSize: scene.gridSettings?.cellSize ?? 50,
          bounds: { width: scene.width ?? Infinity, height: scene.height ?? Infinity },
          toCellCenter: (point) => grid.cellCenter(grid.cellAtPoint(point.x, point.y)),
        });

        const operation = Symbol('gather');
        tokens.forEach((token, index) => {
          const place = places[index];
          if (!place) return;
          const isOnFloor = (token.floorId ?? 'base') === floorId;
          markTeleport(token.id, place, operation);
          api.tokens.move(sceneId, token.id, sizes.toCenter(token, place), {
            animate: isOnFloor,
            ...(isOnFloor ? {} : { floorId }),
          });
        });

        const left = places.filter((place) => !place).length;
        if (left > 0) api.notifications.warning('Не всем хватило места', `Осталось: ${left}`);
      }

      api.contextMenu.register({
        id: 'gather',
        target: 'scene',
        label: 'Собрать выделенных сюда',
        icon: 'tabler:users-group',
        gmOnly: true,
        isVisible: () => selection.getTokens().length > 0,
        onSelect({ sceneId, x, y }) {
          try {
            gatherAt(sceneId, x, y);
          } catch (error) {
            reportFailure(api, 'Не удалось собрать токены', error);
          }
        },
      });
      onStop(() => api.contextMenu.unregister('gather'));
    }),
};
