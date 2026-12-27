import { type ShallowRef, shallowRef } from 'vue';

import type { ModuleApi, SettingValue } from './vttg';

/** Значения настроек по ключам из module.json. */
export type SettingValues = Readonly<Record<string, SettingValue | undefined>>;

/**
 * Варианты настройки-списка: значение из module.json → то, что с ним делает код.
 * Первый вариант — по умолчанию.
 */
export type Choices<T> = Readonly<Record<string, T>>;

/** Общая палитра оформления. Названия цветов — в module.json. */
export const COLORS = {
  coral: '#ff8a70',
  red: '#ef4444',
  gold: '#facc15',
  green: '#4ade80',
  blue: '#60a5fa',
  violet: '#a78bfa',
} as const satisfies Choices<string>;

/** Вариант по значению настройки. Незнакомое значение даёт первый. */
export function pickChoice<T>(choices: Choices<T>, value: SettingValue | undefined): T {
  const name = String(value);
  return Object.hasOwn(choices, name) ? choices[name]! : Object.values(choices)[0]!;
}

/** Выбранный вариант настройки, следует за её сменой. */
export function watchChoice<T>(
  api: ModuleApi,
  onStop: (cleanup: () => void) => void,
  key: string,
  choices: Choices<T>,
): Readonly<ShallowRef<T>> {
  const chosen = shallowRef(pickChoice(choices, api.settings.get(key))) as ShallowRef<T>;
  onStop(api.settings.onChange(key, (value) => (chosen.value = pickChoice(choices, value))));
  return chosen;
}
