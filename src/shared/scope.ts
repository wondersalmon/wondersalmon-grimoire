import { runCleanups } from './cleanup';
import type { HookEvents, ModuleApi } from './vttg';

type OnStop = (cleanup: () => void) => void;

/**
 * Запускает функцию модуля так, чтобы она всегда убирала за собой: `setup`
 * складывает действия уборки, а сбой посреди запуска снимает уже сделанное.
 */
export function withCleanups(
  setup: (onStop: OnStop) => void,
): () => void {
  const cleanups: Array<() => void> = [];
  const stop = () => runCleanups(cleanups.splice(0).reverse());

  try {
    setup((cleanup) => cleanups.push(cleanup));
  } catch (error) {
    stop();
    throw error;
  }
  return stop;
}

/** Подписывается на событие и сразу записывает отписку: сбой следующей строки её не потеряет. */
export function listen<Event extends keyof HookEvents>(
  api: ModuleApi,
  onStop: OnStop,
  event: Event,
  handler: HookEvents[Event],
): void {
  const hookId = api.hooks.on(event, handler);
  onStop(() => api.hooks.off(hookId));
}
