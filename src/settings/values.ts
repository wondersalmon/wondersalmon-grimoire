import { onUnmounted, reactive } from 'vue';

import { runCleanups } from '../shared/cleanup';
import { reportFailure } from '../shared/report';
import type { ModuleApi, SettingValue } from '../shared/vttg';
import type { SettingValues } from '../sections';

/** Значения настроек модуля для окна: следуют за сменой в мире, в том числе чужой. */
export function useSettingValues(api: ModuleApi) {
  const { settings } = api;
  const keys = settings.list().map(({ key }) => key);
  const values = reactive(Object.fromEntries(keys.map((key) => [key, settings.get(key)]))) as Record<
    string,
    SettingValue | undefined
  >;
  const unsubscribers = keys.map((key) => settings.onChange(key, (value) => (values[key] = value)));
  onUnmounted(() => runCleanups(unsubscribers));

  return {
    values: values as SettingValues,
    /** `false` — не сохранилось, и поле должно вернуться к прежнему значению. */
    async save(key: string, value: SettingValue): Promise<boolean> {
      try {
        await settings.set(key, value);
        values[key] = value;
        return true;
      } catch (error) {
        reportFailure(api, 'Настройка не сохранилась', error);
        return false;
      }
    },
  };
}
