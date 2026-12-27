import { watch } from 'vue';

import { LOG_TAG } from '../shared/report';
import { getWorldStore } from '../shared/worldStore';

/**
 * Пауза игрока на время перерыва. Мир на паузу ставит мастер, см. `worldPause.ts`, а
 * это запас на случай, если у него не вышло: стор переключает паузу только в своей
 * вкладке, поэтому каждый игрок ставит и снимает её у себя. Мастеру её так не ставим:
 * кнопка паузы VTTG переключает состояние на сервере, и если экран мастера показывает
 * другое, она сработает наоборот. Если управлять паузой нельзя, перерыв идёт без неё.
 */
export function createGamePause() {
  const store = getWorldStore();
  let isOurs = false;

  function set(isPaused: boolean): boolean {
    if (typeof store?.setGamePaused !== 'function') return false;
    try {
      store.setGamePaused(isPaused);
      return true;
    } catch (error) {
      console.error(`${LOG_TAG} Не удалось переключить паузу`, error);
      return false;
    }
  }

  // Мастер снял паузу кнопкой VTTG: дальше она не наша, и конец перерыва её не тронет.
  const unwatch = watch(
    () => store?.isGamePaused,
    (isPaused) => {
      if (!isPaused) isOurs = false;
    },
    { flush: 'sync' },
  );

  /** Снимает паузу, если её поставил перерыв, а мастер не поставил свою. */
  function end(isPausedByGm = false): void {
    if (!isOurs) return;
    isOurs = false;
    if (!isPausedByGm) set(false);
  }

  return {
    start(): void {
      if (store?.isGamePaused === false) isOurs = set(true);
    },
    end,
    stop(): void {
      end();
      unwatch();
    },
  };
}
