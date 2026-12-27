import type { ModuleApi } from './vttg';
import { runCleanups } from './cleanup';

export interface Feature {
  /** Совпадает с ключом настройки-переключателя в module.json. */
  key: string;
  /** Запускает функцию и возвращает действие, которое её полностью выключает. */
  start(api: ModuleApi): () => void;
}

/** Функции с общим переключателем. */
export interface FeatureGroup {
  /** Ключ общего переключателя в module.json. Своих переключателей функций он не меняет. */
  key: string;
  features: readonly Feature[];
}

/** Подраздел без настройки считается включённым. */
const isGroupEnabled = (api: ModuleApi, key: string): boolean => api.settings.get(key) !== false;

/** Включена ли функция сейчас: и сама, и её подраздел. */
export const isFeatureEnabled = (api: ModuleApi, groupKey: string, key: string): boolean =>
  isGroupEnabled(api, groupKey) && api.settings.get(key) === true;

/**
 * Включает и выключает функции вслед за настройками мира.
 * Сбой одной функции не мешает остальным.
 */
export function runFeatures(api: ModuleApi, groups: readonly FeatureGroup[]): void {
  const running = new Map<string, () => void>();
  const unsubscribers: Array<() => void> = [];

  function guard(action: string, key: string, run: () => void): void {
    try {
      run();
    } catch (error) {
      console.error(`[${api.moduleId}] Не удалось ${action} «${key}»`, error);
    }
  }

  function stop(key: string): void {
    const stopFeature = running.get(key);
    if (!stopFeature) return;

    running.delete(key);
    guard('выключить', key, stopFeature);
  }

  // До запуска функций: если запуск прервётся, уже включённые всё равно снимутся.
  api.onDispose(() => {
    runCleanups(unsubscribers);
    for (const key of [...running.keys()]) stop(key);
  });

  for (const { key: groupKey, features } of groups) {
    const enabledKeys = new Set<string>();
    let isGroupOn = true;

    const sync = (feature: Feature): void => {
      if (!isGroupOn || !enabledKeys.has(feature.key)) {
        stop(feature.key);
      } else if (!running.has(feature.key)) {
        guard('включить', feature.key, () => running.set(feature.key, feature.start(api)));
      }
    };

    const setEnabled = (feature: Feature, enabled: boolean): void => {
      if (enabled) enabledKeys.add(feature.key);
      else enabledKeys.delete(feature.key);
      sync(feature);
    };

    guard('подключить', groupKey, () => {
      unsubscribers.push(
        api.settings.onChange(groupKey, (value) => {
          isGroupOn = value !== false;
          features.forEach(sync);
        }),
      );
      isGroupOn = isGroupEnabled(api, groupKey);
    });

    for (const feature of features) {
      guard('подключить', feature.key, () => {
        unsubscribers.push(
          api.settings.onChange(feature.key, (value) => setEnabled(feature, value === true)),
        );
        setEnabled(feature, api.settings.get(feature.key) === true);
      });
    }
  }
}
