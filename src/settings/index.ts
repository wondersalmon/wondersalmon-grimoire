import { h, markRaw } from 'vue';

import type { ModuleApi } from '../shared/vttg';
import type { Section } from '../sections';
import { provideSettings } from './opener';
import SettingsButton from './SettingsButton.vue';
import SettingsWindow from './SettingsWindow.vue';

const SLOT = 'settings:sections';
const TITLE = 'Гримуар мастера';

/**
 * Кнопка в «Настройках», которая открывает окно модуля. Возвращает действие, которое её
 * убирает. Настройки общие на мир, поэтому кнопку видит только мастер. Свой раздел VTTG
 * «Мир → Модули» остаётся: спрятать его модуль не может.
 */
export function showSettings(api: ModuleApi, sections: readonly Section[]): () => void {
  if (!api.scene.isGM()) return () => {};
  // Окно VTTG может сделать свойства реактивными, а внутри них компоненты.
  let modalId: string | null = null;
  const close = () => {
    if (modalId) api.modals.close(modalId);
    modalId = null;
  };
  const open = (featureKey?: string) => {
    // Окно уже может быть открыто на другой функции.
    close();
    const props = markRaw({ api, sections: markRaw([...sections]), featureKey });
    modalId = api.modals.open({ title: TITLE, component: SettingsWindow, props });
  };
  const withdraw = provideSettings(open);
  api.extensions.register({
    slotName: SLOT,
    label: TITLE,
    icon: 'tabler:book-2',
    component: {
      inheritAttrs: false,
      render: () => h(SettingsButton, { label: TITLE, onPress: () => open() }),
    },
  });
  return () => {
    withdraw();
    api.extensions.unregister(SLOT);
    close();
  };
}
