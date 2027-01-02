import { parseJson, isText } from './guards';
import { LOG_TAG } from './report';
import type { ModuleApi } from './vttg';

const KEY = 'masters';
/** Больше id в строку настройки не поместится: давно не заходившие уступают место. */
const MAX_COUNT = 12;

function read(value: unknown): string[] {
  const ids = parseJson(value);
  return Array.isArray(ids) ? ids.filter((id) => isText(id, 100)) : [];
}

/**
 * Записывает этого мастера в список мастеров мира. Роли автора сообщения VTTG не говорит,
 * а менять настройку мира может только мастер, поэтому списку можно верить.
 */
export function joinMasters(api: ModuleApi): void {
  const userId = api.scene.getLoggedUserId();
  if (!userId || !api.scene.isGM()) return;

  function join(value: unknown): void {
    const ids = read(value);
    if (ids.includes(userId!)) return;
    api.settings
      .set(KEY, JSON.stringify([...ids, userId].slice(-MAX_COUNT)))
      .catch((error: unknown) =>
        console.error(`${LOG_TAG} Мастер не записан: его титры игроки не увидят`, error),
      );
  }
  // Два мастера могли войти разом, и запись одного затёрла другую.
  api.onDispose(api.settings.onChange(KEY, join));
  join(api.settings.get(KEY));
}

/**
 * Оставляет в списке только этого мастера. Остальные действующие впишут себя сами: кто в
 * мире — сразу, остальные — когда войдут.
 */
export async function forgetMasters(api: ModuleApi): Promise<void> {
  const userId = api.scene.getLoggedUserId();
  if (!userId) throw new Error('Вы не вошли в мир');
  await api.settings.set(KEY, JSON.stringify([userId]));
}

/** Узнаёт, от мастера ли сообщение. Автора сообщения чата ставит сервер. */
export function watchMasters(
  api: ModuleApi,
  onStop: (cleanup: () => void) => void,
  onChange: () => void = () => {},
): (userId: string | undefined) => boolean {
  let ids = read(api.settings.get(KEY));
  onStop(
    api.settings.onChange(KEY, (value) => {
      ids = read(value);
      onChange();
    }),
  );
  return (userId) =>
    !!userId &&
    (ids.includes(userId) || (api.scene.isGM() && userId === api.scene.getLoggedUserId()));
}
