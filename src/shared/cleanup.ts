import { LOG_TAG } from './report';

/** Выполняет все действия уборки: сбой одного не отменяет остальные. */
export function runCleanups(cleanups: Iterable<() => void>): void {
  for (const cleanup of cleanups) {
    try {
      cleanup();
    } catch (error) {
      console.error(`${LOG_TAG} Не удалось убрать за собой`, error);
    }
  }
}
