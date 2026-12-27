import type { ModuleApi } from './vttg';

/** Метка в консоли там, где `api` под рукой нет. */
export const LOG_TAG = '[wondersalmon-grimoire]';

/**
 * Показывает пользователю, почему действие не вышло. VTTG бросает ошибку сразу,
 * если не хватает прав или закрыта сцена.
 */
export function reportFailure(api: ModuleApi, title: string, error: unknown): void {
  console.error(`[${api.moduleId}] ${title}`, error);
  api.notifications.error(title, error instanceof Error ? error.message : undefined);
}

/** Выполняет действие, а при отказе объясняет его. Возвращает, получилось ли. */
export async function attempt(
  api: ModuleApi,
  title: string,
  action: () => unknown,
): Promise<boolean> {
  try {
    await action();
    return true;
  } catch (error) {
    reportFailure(api, title, error);
    return false;
  }
}
