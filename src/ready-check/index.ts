import { h, watch } from 'vue';

import type { Feature } from '../shared/featureRunner';
import { withCleanups } from '../shared/scope';
import { addToToolbar } from '../shared/toolbar';
import ToolbarButton from '../shared/ToolbarButton.vue';
import { addToOverlay } from '../shared/sceneOverlay';
import { createCaption } from '../shared/caption/caption';
import BreakPanel from './BreakPanel.vue';
import { createBreakRoom } from './breakRoom';
import { playChime } from './chime';
import { findPortrait } from './portrait';
import { readUserName } from '../shared/userName';

const COFFEE = [
  'M4 9h12v6a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V9Z',
  'M16 10h2a2.5 2.5 0 0 1 0 5h-2',
  'M8 3v2M12 3v2',
];
const CAPTION_DURATION = 4000;
/** Кто зашёл посреди перерыва, объявления о начале уже не видит. */
const FRESH = 5000;
/** Время конца отсчёта у игрока плавает вместе с сетью: сдвиг меньше этого — тот же отсчёт. */
const SAME_COUNTDOWN = 60_000;
/** Дольше `setTimeout` не умеет и сработал бы сразу. */
const MAX_DELAY = 2 ** 31 - 1;

/** Перерыв: пауза игры и панель, на которой видно, кто отошёл и кто вернулся. */
export const readyCheck: Feature = {
  key: 'ready-check',
  start: (api) =>
    withCleanups((onStop) => {
      const userId = api.scene.getLoggedUserId();
      if (!userId) return;

      const caption = createCaption(api, 'break-caption', {
        duration: CAPTION_DURATION,
        place: 'top',
      });
      onStop(caption.stop);
      const room = createBreakRoom(api, { userId, name: readUserName(api) });
      onStop(room.stop);
      onStop(
        watch(room.current, (state, before) => {
          if (state && state.id !== before?.id) {
            if (Date.now() - state.startedAt > FRESH) return;
            caption.show('Перерыв');
            playChime(api, 'start');
          } else if (!state && before) {
            caption.show('Перерыв окончен');
            playChime(api, 'end');
          }
        }),
      );
      /** Конец отсчёта, о котором уже прозвонили. */
      let rungAt = -Infinity;
      onStop(
        watch(
          () => room.current.value?.endsAt,
          (endsAt, _, onCleanup) => {
            const left = (endsAt ?? 0) - Date.now();
            if (typeof endsAt !== 'number' || left <= 0 || left > MAX_DELAY) return;
            if (Math.abs(endsAt - rungAt) < SAME_COUNTDOWN) return;
            const timer = setTimeout(() => {
              rungAt = endsAt;
              playChime(api, 'start');
            }, left);
            onCleanup(() => clearTimeout(timer));
          },
          { immediate: true },
        ),
      );
      onStop(
        addToOverlay(api, {
          id: 'ready-check',
          order: 5,
          component: BreakPanel,
          props: { room, findPortrait: (id: string) => findPortrait(api, id) },
        }),
      );

      if (!room.isGM) return;
      // Мастер в перерыве занят другим и на панель не смотрит.
      onStop(
        watch(
          () => {
            const players = room.current.value?.people.filter((it) => it.userId !== userId) ?? [];
            return players.length > 0 && players.every(({ status }) => status === 'back');
          },
          (isEveryoneBack) => {
            if (isEveryoneBack) api.notifications.success('Все на месте', 'Можно продолжать игру');
          },
        ),
      );
      const render = () => {
        const isOpen = room.current.value !== null;
        return h(ToolbarButton, {
          label: isOpen ? 'Закончить перерыв' : 'Объявить перерыв',
          paths: COFFEE,
          isActive: isOpen,
          onPress: isOpen ? room.close : room.open,
        });
      };
      onStop(addToToolbar(api, { id: 'ready-check', order: 11, component: { render } }));
    }),
};
