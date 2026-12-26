import type { ModuleApi } from './vttg';
import { runCleanups } from './cleanup';

export interface Feature {
  /** Совпадает с ключом настройки-переключателя в module.json. */
  key: string;
  /** Запускает функцию и возвращает действие, которое её полностью выключает. */
  start(api: ModuleApi): () => void;
}

/** Часть модуля с общим переключателем. */
export interface FeatureSection {
  /** Ключ общего переключателя в module.json. Своих переключателей функций он не меняет. */
  key: string;
  features: readonly Feature[];
}

/** Раздел без настройки считается включённым. */
const isSectionEnabled = (api: ModuleApi, key: string): boolean => api.settings.get(key) !== false;

/** Включена ли функция сейчас: и сама, и весь её раздел. */
export const isFeatureEnabled = (api: ModuleApi, sectionKey: string, key: string): boolean =>
  isSectionEnabled(api, sectionKey) && api.settings.get(key) === true;

/**
 * Включает и выключает функции вслед за настройками мира.
 * Сбой одной функции не мешает остальным.
 */
export function runFeatures(api: ModuleApi, sections: readonly FeatureSection[]): void {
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

  for (const { key: sectionKey, features } of sections) {
    const enabledKeys = new Set<string>();
    let isSectionOn = true;

    const sync = (feature: Feature): void => {
      if (!isSectionOn || !enabledKeys.has(feature.key)) {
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

    guard('подключить', sectionKey, () => {
      unsubscribers.push(
        api.settings.onChange(sectionKey, (value) => {
          isSectionOn = value !== false;
          features.forEach(sync);
        }),
      );
      isSectionOn = isSectionEnabled(api, sectionKey);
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
