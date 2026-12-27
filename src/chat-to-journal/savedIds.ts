import type { ModuleApi } from '../shared/vttg';

/** Старые сообщения уступают место новым: повторно нажимают обычно недавние. */
const MAX_COUNT = 500;

function read(key: string): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value.filter((it) => typeof it === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Какие сообщения участник уже сохранил. Помнит браузер, поэтому после перезагрузки
 * страницы они не сохранятся второй раз. Без памяти браузера список живёт до неё.
 */
export function createSavedIds(api: ModuleApi) {
  const key = `${api.moduleId}:journal-saved:${api.scene.getLoggedUserId() ?? ''}`;
  let ids = read(key);
  return {
    has: (id: string): boolean => ids.includes(id),
    add(id: string): void {
      // Перечитываем: другая вкладка могла дописать своё.
      ids = [...new Set([...ids, ...read(key), id])].slice(-MAX_COUNT);
      try {
        localStorage.setItem(key, JSON.stringify(ids));
      } catch {
        // Память браузера недоступна или полна.
      }
    },
  };
}
