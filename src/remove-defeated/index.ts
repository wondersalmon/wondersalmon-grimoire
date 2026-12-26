import { h, shallowRef, watch } from 'vue';

import type { Feature } from '../shared/featureRunner';
import { type Choices, watchChoice } from '../shared/look';
import { reportFailure } from '../shared/report';
import { withCleanups } from '../shared/scope';
import { addToToolbar } from '../shared/toolbar';
import type { Encounter } from '../shared/vttg';
import ToolbarButton from '../shared/ToolbarButton.vue';
import { createDefeatedTracker } from '../defeated';
import { hasOwner } from '../turnOrder';

const SKULL = [
  'M12 4a7 7 0 0 0-7 7c0 2.4 1.2 4 3 5v2.5h8V16c1.8-1 3-2.6 3-5a7 7 0 0 0-7-7Z',
  'M9.5 11.5h.01M14.5 11.5h.01M12 14v1',
];

/** Настройка «что убирать»: убирать ли токены и со сцены. */
export const REMOVE_FROM: Choices<boolean> = { scene: true, combat: false };

/**
 * «Уборка выбывших», кнопка мастера: убирает их из боя и, если так выбрано, токены со
 * сцены. Само существо остаётся в мире. Стоит в панели весь бой,
 * чтобы её было легко найти, и объясняет, почему убирать некого. Персонажей
 * игроков не трогает, ноль хитов у них ещё не смерть.
 */
export const removeDefeated: Feature = {
  key: 'remove-defeated',
  start: (api) =>
    withCleanups((onStop) => {
      if (!api.scene.isGM()) return;

      const encounter = shallowRef<Encounter | null>(api.combat.getEncounter());
      const defeated = createDefeatedTracker(api, 'defeated-health');
      onStop(defeated.stop);

      const fromScene = watchChoice(api, onStop, 'remove-defeated-from', REMOVE_FROM);
      const getPlace = () => (fromScene.value ? 'из боя и со сцены' : 'из боя');

      const listWithoutHealth = () =>
        encounter.value?.entries.filter(({ actorId }) => defeated.isDefeated(actorId)) ?? [];
      const listDefeated = () => listWithoutHealth().filter((entry) => !hasOwner(entry));

      function explain(): void {
        const reason =
          listWithoutHealth().length > 0
            ? 'Без здоровья только персонажи игроков, а они ещё могут спастись. Уберите их в трекере инициативы, если нужно.'
            : 'Выбывших существ не видно. Проверяются токены на открытой сцене, у которых система показывает здоровье.';
        api.notifications.info('Убирать из боя некого', reason);
      }

      function remove(): void {
        const entries = listDefeated();
        if (entries.length === 0) {
          explain();
          return;
        }
        try {
          for (const { actorId } of entries) api.combat.remove(actorId);
          if (!fromScene.value) return;
          const defeatedIds = new Set(entries.map(({ actorId }) => actorId));
          const scene = api.scene.getCurrentScene();
          for (const { id, actorId } of scene?.tokens ?? []) {
            if (actorId && defeatedIds.has(actorId)) api.tokens.remove(scene!.id, id);
          }
        } catch (error) {
          reportFailure(api, 'Не удалось убрать выбывших', error);
        }
      }

      const hookIds = [
        api.hooks.on('combat:updated', (state) => void (encounter.value = state)),
        api.hooks.on('combat:ended', () => void (encounter.value = null)),
      ];
      onStop(() => hookIds.forEach((hookId) => api.hooks.off(hookId)));

      const render = () => {
        const count = listDefeated().length;
        return h(ToolbarButton, {
          label: `Убрать выбывших ${getPlace()}: ${count > 0 ? count : 'пока некого'}`,
          paths: SKULL,
          count,
          isMuted: count === 0,
          onPress: remove,
        });
      };
      let hide = () => {};
      onStop(() => hide());
      onStop(
        watch(
          () => encounter.value?.isActive === true,
          (isFighting) => {
            hide();
            hide = isFighting
              ? addToToolbar(api, { id: 'remove-defeated', order: 20, component: { render } })
              : () => {};
          },
          { immediate: true },
        ),
      );
    }),
};
