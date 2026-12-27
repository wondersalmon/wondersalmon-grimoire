import type { TokenMenuContext, TokenTarget } from '../shared/vttg';
import type { Feature } from '../shared/featureRunner';
import { watchChoice } from '../shared/look';
import { attempt } from '../shared/report';
import { withCleanups } from '../shared/scope';
import { openSettings } from '../settings/opener';
import { addToOverlay } from '../shared/sceneOverlay';
import BossBars from './BossBars.vue';
import { BOSS_KEY, createBossTracker, readBossMark } from './bosses';
import { bossLook } from './look';

const toTarget = ({ sceneId, tokenId }: TokenMenuContext): TokenTarget => ({
  kind: 'token',
  id: tokenId,
  sceneId,
});

/** Крупная полоса здоровья отмеченных фишек. Работает с любой игровой системой. */
export const bossBar: Feature = {
  key: 'boss-bar',
  start: (api) =>
    withCleanups((onStop) => {
      const tracker = createBossTracker(api);
      const isBoss = (context: TokenMenuContext) =>
        readBossMark(api.moduleData.get(toTarget(context), BOSS_KEY)) !== null;

      const size = watchChoice(api, onStop, 'boss-bar-size', bossLook['boss-bar-size']);
      const color = watchChoice(api, onStop, 'boss-bar-color', bossLook['boss-bar-color']);
      const fill = watchChoice(api, onStop, 'boss-bar-fill', bossLook['boss-bar-fill']);
      const frame = watchChoice(api, onStop, 'boss-bar-frame', bossLook['boss-bar-frame']);

      api.canvas.registerTokenDecoration({
        id: 'boss-mark',
        create(context) {
          tracker.remember(context);
          return () => tracker.forget(context);
        },
        update: tracker.syncMark,
      });
      onStop(() => api.canvas.unregisterTokenDecoration('boss-mark'));

      api.canvas.registerTokenDisplay({
        id: 'boss-health',
        component: tracker.HealthProbe,
        placement: 'append',
      });
      onStop(() => api.canvas.unregisterTokenDisplay('boss-health'));

      api.contextMenu.register({
        id: 'boss-show',
        target: 'token',
        group: 'Мастер',
        label: 'Показать босс-бар',
        icon: 'tabler:crown',
        gmOnly: true,
        isVisible: (context) => !isBoss(context),
        // Имя не подставляем: игроки могли его ещё не знать.
        onSelect: (context) =>
          attempt(api, 'Не удалось показать босс-бар', () =>
            api.moduleData.set(toTarget(context), BOSS_KEY, { name: '', since: Date.now() }),
          ),
      });
      onStop(() => api.contextMenu.unregister('boss-show'));

      api.contextMenu.register({
        id: 'boss-hide',
        target: 'token',
        group: 'Мастер',
        label: 'Убрать босс-бар',
        icon: 'tabler:crown-off',
        gmOnly: true,
        isVisible: isBoss,
        onSelect: (context) =>
          attempt(api, 'Не удалось убрать босс-бар', () =>
            api.moduleData.delete(toTarget(context), BOSS_KEY),
          ),
      });
      onStop(() => api.contextMenu.unregister('boss-hide'));

      onStop(
        addToOverlay(api, {
          id: 'boss-bar',
          order: 10,
          component: BossBars,
          props: {
            bosses: tracker.bosses,
            size,
            color,
            fill,
            frame,
            isGM: () => api.scene.isGM(),
            configure: () => openSettings('boss-bar'),
            // Отказ показывает сама полоса.
            rename: (target: TokenTarget, name: string) =>
              api.moduleData.set(target, BOSS_KEY, {
                since: readBossMark(api.moduleData.get(target, BOSS_KEY))?.since ?? 0,
                name,
              }),
            remove: (target: TokenTarget) => api.moduleData.delete(target, BOSS_KEY),
          },
        }),
      );
    }),
};
