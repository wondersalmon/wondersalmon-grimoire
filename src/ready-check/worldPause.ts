import { watch } from 'vue';

import type { ModuleApi } from '../shared/vttg';
import { tabMemory } from '../shared/tabMemory';
import { getWorldStore } from '../shared/worldStore';

/** Через столько миллисекунд без ответа предупреждаем мастера. */
export const PAUSE_TIMEOUT = 3000;
/** А столько ещё ждём опоздавший ответ: пауза из него всё равно наша. */
export const LATE_TIMEOUT = 30_000;

/** Начала рисунков на кнопке паузы VTTG: «пуск», пока мир стоит, и «пауза», пока идёт. */
const ICONS = { paused: 'M7 4v16l13-8', running: 'M6 6a1 1 0 0 1 1-1h2' };

/**
 * Родная кнопка паузы мастера. Подписи у неё нет, поэтому узнаём её по значку: он ещё и
 * говорит, в каком состоянии кнопка. Обновление VTTG может это сломать.
 */
function findButton(isPaused: boolean): HTMLButtonElement | null {
  const icon = isPaused ? ICONS.paused : ICONS.running;
  const path = document.querySelector(`.hud-rail button path[d^="${icon}"]`);
  return path?.closest('button') ?? null;
}

/**
 * Пауза всего мира на время перерыва. Прямого способа у модулей нет: стор меняет её
 * только в своей вкладке, поэтому клиент мастера нажимает родную кнопку. Не вышло —
 * остаётся пауза, которую каждый игрок ставит у себя, см. `gamePause.ts`.
 *
 * Кнопка переключает состояние на сервере, и ответ приходит не сразу. Пока его нет,
 * второй раз не нажимаем: запоминаем, чего хотим, и сверяемся, когда он придёт.
 */
export function createWorldPause(api: ModuleApi) {
  const store = getWorldStore();
  /** Чей перерыв поставил паузу. Переживает перезагрузку страницы. */
  const key = `${api.moduleId}:paused-by`;
  /** Какого состояния ждём от сервера после нажатия. */
  let expected: boolean | null = null;
  /** Что должно быть в итоге. `null` — нам всё равно. */
  let wanted: boolean | null = null;
  let isLate = false;
  let isStopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const isPaused = () => store?.isGamePaused === true;
  const holder = () => tabMemory.load(key);
  const forget = () => tabMemory.forget(key);

  function warn(): void {
    if (wanted === true) {
      api.notifications.warning(
        'Мир не встал на паузу',
        'Пауза есть только у игроков. Для всего мира её ставит кнопка в левой панели.',
      );
    } else {
      api.notifications.warning('Мир остался на паузе', 'Снимите её кнопкой в левой панели.');
    }
  }

  function giveUp(): void {
    if (wanted === true) forget();
    wanted = null;
  }

  /** Ждёт ответа на нажатие: сначала предупреждает, потом сдаётся. */
  function wait(): void {
    clearTimeout(timer);
    isLate = false;
    timer = setTimeout(() => {
      isLate = true;
      if (wanted !== null && wanted !== isPaused()) warn();
      timer = setTimeout(() => {
        expected = null;
        isLate = false;
        if (wanted !== isPaused()) giveUp();
        settle();
      }, LATE_TIMEOUT - PAUSE_TIMEOUT);
    }, PAUSE_TIMEOUT);
  }

  /** Приводит паузу к желаемой, если ответа на прошлое нажатие уже не ждём. */
  function settle(): void {
    if (expected !== null && !isLate) return;
    if (wanted !== null && wanted !== isPaused()) {
      const button = findButton(!wanted);
      if (button) {
        expected = wanted;
        wait();
        button.click();
        return;
      }
      warn();
      giveUp();
    }
    if (expected !== null) return;
    wanted = null;
    if (isStopped) unwatch();
  }

  const unwatch = watch(
    () => store?.isGamePaused,
    (value) => {
      if (value === expected) {
        expected = null;
        isLate = false;
        clearTimeout(timer);
        // Значок на кнопке сменится только после отрисовки.
        setTimeout(settle);
      } else if (value === false) {
        // Паузу снял мастер: следующая уже не наша, и конец перерыва её не тронет.
        forget();
        wanted = null;
      }
    },
    { flush: 'sync' },
  );

  function end(breakId: string): void {
    if (holder() !== breakId) return;
    forget();
    wanted = false;
    settle();
  }

  return {
    /** На паузе ли мир не из-за перерыва. */
    isPausedByGm: () => isPaused() && holder() === null,
    start(breakId: string): void {
      if (!store) return;
      // Мир уже стоит, и не из-за нас: это пауза мастера.
      if (isPaused() && expected === null && holder() === null) return;
      tabMemory.save(key, breakId);
      wanted = true;
      settle();
    },
    end,
    /** Перерыв сменил другой, начатый в ту же секунду: наша пауза теперь его. */
    handOver(breakId: string, nextId: string): void {
      if (holder() === breakId) tabMemory.save(key, nextId);
    },
    /** Снимает паузу перерыва, которого больше нет. */
    releaseLost(currentId: string | undefined): void {
      const lost = holder();
      if (lost !== null && lost !== currentId) end(lost);
    },
    stop(): void {
      isStopped = true;
      const breakId = holder();
      if (breakId !== null) end(breakId);
      // Ответа ещё ждём — следить перестанем после него.
      else settle();
    },
  };
}
