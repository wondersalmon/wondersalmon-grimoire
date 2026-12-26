import type { ModuleApi } from '../shared/vttg';
import { getWorldStore } from '../worldStore';

const MAX_LENGTH = 100;

/**
 * Имя того, кто вошёл. В API модулей его нет: берём из стора приложения, а если
 * он изменится, из своего сообщения в чате.
 */
export function readUserName(api: ModuleApi): string {
  const userId = api.scene.getLoggedUserId();
  let name = getWorldStore()?.currentUser?.username;
  name ||= api.chat.getMessages().find(({ authorId }) => authorId === userId)?.authorName;
  return typeof name === 'string' && name ? name.slice(0, MAX_LENGTH) : 'Участник';
}
