import {
  type Component,
  defineComponent,
  h,
  onErrorCaptured,
  shallowRef,
} from 'vue';

import './overlay.css';
import { LOG_TAG } from './report';
import type { ModuleApi } from './vttg';

const SLOT = 'scene:overlay';

interface OverlayPart {
  id: string;
  /** Меньше — выше на экране. */
  order: number;
  component: Component;
  props: Record<string, unknown>;
}

/**
 * Слой модуля поверх сцены. Слот у модуля один, поэтому все его функции рисуются
 * в общем слое.
 */
export function createOverlay() {
  const parts = shallowRef<readonly OverlayPart[]>([]);

  const Overlay = defineComponent({
    name: 'QolOverlay',
    // Слот передаёт свои параметры (isAdmin), в разметке они не нужны.
    inheritAttrs: false,
    setup() {
      onErrorCaptured((error) => {
        console.error(`${LOG_TAG} Ошибка в слое поверх сцены`, error);
        return false;
      });

      return () =>
        h(
          'div',
          { class: 'qol-overlay' },
          parts.value.map((part) => h(part.component, { key: part.id, ...part.props })),
        );
    },
  });

  /** Показывает компонент в слое и возвращает действие, которое его убирает. */
  return function addToOverlay(api: ModuleApi, part: OverlayPart): () => void {
    if (parts.value.length === 0) {
      api.extensions.register({ slotName: SLOT, component: Overlay });
    }
    parts.value = [...parts.value, part].sort((a, b) => a.order - b.order);

    return () => {
      if (!parts.value.includes(part)) return;

      parts.value = parts.value.filter((entry) => entry !== part);
      if (parts.value.length === 0) api.extensions.unregister(SLOT);
    };
  };
}
