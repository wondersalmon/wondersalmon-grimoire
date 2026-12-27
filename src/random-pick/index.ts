import type { Feature } from '../shared/featureRunner';
import { withCleanups } from '../shared/scope';
import { trackSelection } from '../shared/selection';
import type { PixiGraphics, TokenDecorationContext } from '../shared/vttg';

const ID = 'random-pick';
const RING = { color: 0x38bdf8, width: 6, alpha: 0.95 };
/** Сколько миллисекунд обведён выбранный токен. */
export const HIGHLIGHT_DURATION = 6000;

/**
 * Пункт мастера в меню токена: выбирает один из выделенных. Имена у существ
 * часто одинаковые, поэтому токен ещё и обводит. Игроки ничего не видят: рисует
 * только клиент мастера.
 */
export const randomPick: Feature = {
  key: ID,
  start: (api) =>
    withCleanups((onStop) => {
      if (!api.scene.isGM()) return;

      const selection = trackSelection(api);
      onStop(selection.stop);

      const rings = new Map<TokenDecorationContext, PixiGraphics>();
      let pickedId: string | null = null;
      let timer: ReturnType<typeof setTimeout> | undefined;

      function draw({ tokenId, getSize }: TokenDecorationContext, ring: PixiGraphics): void {
        if (ring.destroyed) return;
        ring.clear();
        if (tokenId !== pickedId) return;
        const half = getSize() / 2;
        ring.circle(half, half, half + 6).stroke(RING);
      }

      function highlight(tokenId: string | null): void {
        pickedId = tokenId;
        rings.forEach((ring, context) => draw(context, ring));
      }

      /** Со сменой сцены VTTG уничтожает рисунки, но уборку украшения не вызывает. */
      function forgetOldScenes(sceneId: string): void {
        for (const context of rings.keys()) if (context.sceneId !== sceneId) rings.delete(context);
      }

      api.canvas.registerTokenDecoration({
        id: ID,
        create(context) {
          forgetOldScenes(context.sceneId);
          const ring = new context.pixi.Graphics();
          context.container.addChild(ring);
          rings.set(context, ring);
          draw(context, ring);
          return () => rings.delete(context);
        },
        update(context) {
          const ring = rings.get(context);
          if (ring) draw(context, ring);
        },
      });
      onStop(() => api.canvas.unregisterTokenDecoration(ID));
      onStop(() => clearTimeout(timer));

      const nameOf = (tokenId: string): string | undefined =>
        [...rings.keys()].find((context) => context.tokenId === tokenId)?.getEntity()?.name;

      api.contextMenu.register({
        id: ID,
        target: 'token',
        group: 'Мастер',
        label: 'Выбрать случайно',
        icon: 'tabler:arrows-shuffle',
        gmOnly: true,
        isVisible({ tokenId }) {
          const tokens = selection.getTokens();
          return tokens.length > 1 && tokens.some(({ id }) => id === tokenId);
        },
        onSelect() {
          const tokens = selection.getTokens();
          const picked = tokens[Math.floor(Math.random() * tokens.length)];
          if (!picked) return;
          highlight(picked.id);
          clearTimeout(timer);
          timer = setTimeout(() => highlight(null), HIGHLIGHT_DURATION);
          api.notifications.success(
            `Жребий: ${nameOf(picked.id) ?? 'токен без имени'}`,
            `Из ${tokens.length} выделенных. Токен обведён на карте.`,
          );
        },
      });
      onStop(() => api.contextMenu.unregister(ID));
    }),
};
