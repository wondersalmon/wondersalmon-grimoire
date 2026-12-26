import { defineComponent, onUnmounted, shallowReactive, watch } from 'vue';

import type { TokenDisplayProps } from './vttg';

/**
 * Пока токен едет, VTTG убирает его вид и возвращает после остановки. Столько
 * миллисекунд помним последние показания, чтобы они не пропадали на каждом ходу.
 */
export const GRACE_PERIOD = 5000;

/**
 * Узнаёт здоровье токенов в любой игровой системе: VTTG отдаёт его только виду
 * токена. Компонент ничего не рисует, а складывает прочитанное в `readings`.
 * Если здоровье токена скрыто от пользователя, запись о нём пропадает.
 */
export function createHealthProbe<T extends object>(read: (props: TokenDisplayProps) => T) {
  const readings = shallowReactive(new Map<string, T>());

  /** Не трогает запись, которую уже заменил новый вид того же токена. */
  function drop({ tokenId, reading }: { tokenId: string; reading: T }): void {
    if (readings.get(tokenId) === reading) readings.delete(tokenId);
  }

  const HealthProbe = defineComponent({
    name: 'QolHealthProbe',
    props: [
      'tokenId',
      'entity',
      'resources',
      'primaryResource',
      'mode',
      'stateLabel',
      'color',
      'isGM',
      'canControl',
    ],
    setup(rawProps) {
      const props = rawProps as unknown as TokenDisplayProps;
      let last: { tokenId: string; reading: T };

      watch(
        () => ({ tokenId: props.tokenId, reading: read(props) }),
        (entry, previous) => {
          if (previous && previous.tokenId !== entry.tokenId) drop(previous);
          readings.set(entry.tokenId, entry.reading);
          last = entry;
        },
        { immediate: true },
      );
      onUnmounted(() => setTimeout(() => drop(last), GRACE_PERIOD));

      return () => null;
    },
  });

  return { readings, HealthProbe };
}
