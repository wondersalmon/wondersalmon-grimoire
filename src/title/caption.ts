import { shallowRef } from 'vue';

import { watchChoice } from '../shared/look';
import { withCleanups } from '../shared/scope';
import type { ModuleApi } from '../shared/vttg';
import { addToOverlay } from '../shared/sceneOverlay';
import { titleLook } from './look';
import TitleCard from './TitleCard.vue';

/** Столько миллисекунд гаснет закреплённая надпись, когда её отпустили. */
export const FADE = 600;

/** Надпись на экране. */
export interface Shown {
  id: string;
  text: string;
  /** Сколько миллисекунд на экране, `null` — закреплена. */
  duration: number | null;
  /** Закрепление сняли, надпись гаснет. */
  isLeaving: boolean;
}

interface CaptionOptions {
  /** Сколько показывать. Нет — столько, сколько выбрано в настройках титра. */
  duration?: number;
  /** `top` — в верхней половине экрана. */
  place?: 'top';
  /** Щелчок по кнопке закрепления. Нет — кнопки тоже нет. */
  onPin?: () => void;
}

/** Крупная надпись поверх сцены: гаснет сама, новая сменяет прежнюю. */
export function createCaption(api: ModuleApi, id: string, options: CaptionOptions = {}) {
  const shown = shallowRef<Shown | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let getDuration = () => options.duration ?? titleLook['title-time'].normal!;

  const remove = withCleanups((onStop) => {
    if (options.duration === undefined) {
      const time = watchChoice(api, onStop, 'title-time', titleLook['title-time']);
      getDuration = () => time.value;
    }
    const look = {
      font: watchChoice(api, onStop, 'title-font', titleLook['title-font']),
      size: watchChoice(api, onStop, 'title-size', titleLook['title-size']),
      color: watchChoice(api, onStop, 'title-color', titleLook['title-color']),
      background: watchChoice(api, onStop, 'title-background', titleLook['title-background']),
    };
    const { place, onPin } = options;
    onStop(
      addToOverlay(api, {
        id,
        order: 0,
        component: TitleCard,
        props: { title: shown, place, onPin, ...look },
      }),
    );
  });

  function set(next: Shown, lifetime: number | null): void {
    shown.value = next;
    clearTimeout(timer);
    if (lifetime !== null) timer = setTimeout(() => (shown.value = null), lifetime);
  }

  return {
    shown,
    show(text: string, key = String(Date.now())): void {
      const duration = getDuration();
      set({ id: key, text, duration, isLeaving: false }, duration);
    },
    /** Оставляет надпись на экране, а погасшую показывает снова. */
    pin: (key: string, text: string): void =>
      set({ id: key, text, duration: null, isLeaving: false }, null),
    /** Гасит закреплённую надпись. */
    release(key: string): void {
      const { value } = shown;
      if (value?.id !== key || value.duration !== null || value.isLeaving) return;
      set({ ...value, isLeaving: true }, FADE);
    },
    stop(): void {
      clearTimeout(timer);
      remove();
    },
  };
}

export type Caption = ReturnType<typeof createCaption>;
