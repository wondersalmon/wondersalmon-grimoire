import { watch } from 'vue';

import type { ModuleApi } from '../shared/vttg';
import type { Caption } from './caption';

const PIN = 'title:pin';
const ASK = 'title:ask';

const isId = (value: unknown): value is string =>
  typeof value === 'string' && value !== '' && value.length <= 100;

/**
 * Закрепление титра у всех. Сокетом идёт только id сообщения чата, а текст каждый
 * берёт у себя: так чужое событие не покажет того, чего нет в чате, а титр шёпотом
 * не увидят посторонние. Закреплённый титр помнят все вкладки, поэтому после
 * перезагрузки страницы его можно спросить у остальных.
 */
export function createPin(
  api: ModuleApi,
  onStop: (cleanup: () => void) => void,
  caption: Caption,
  /** Текст титра из чата. `null` — такого титра нет или он этому участнику не виден. */
  findText: (messageId: string) => string | null,
) {
  let pinnedId: string | null = null;
  /** Отпущенные титры: запоздалый ответ не должен закрепить их снова. */
  const released = new Set<string>();

  const announce = (id: string, isPinned: boolean, to?: string[]) =>
    api.socket.emit(PIN, { id, isPinned }, to && { to });

  /** Показывает закреплённый титр, как только его сообщение есть в чате. */
  function apply(): void {
    if (pinnedId === null) return;
    const { value: shown } = caption.shown;
    if (shown?.id === pinnedId && shown.duration === null) return;
    const text = findText(pinnedId);
    if (text !== null) caption.pin(pinnedId, text);
  }

  function pin(id: string): void {
    pinnedId = id;
    apply();
  }

  function release(id: string): void {
    released.add(id);
    if (pinnedId === id) pinnedId = null;
    caption.release(id);
  }

  onStop(
    api.socket.on(PIN, (payload) => {
      const { id, isPinned } = (payload ?? {}) as Record<string, unknown>;
      if (!isId(id)) return;
      if (isPinned !== true) release(id);
      else if (!released.has(id)) pin(id);
    }),
  );
  onStop(
    api.socket.on(ASK, (payload) => {
      const userId = (payload as { userId?: unknown } | null)?.userId;
      if (pinnedId !== null && isId(userId)) announce(pinnedId, true, [userId]);
    }),
  );
  const hookIds = [
    api.hooks.on('chat:message-deleted', release),
    api.hooks.on('chat:cleared', () => {
      if (pinnedId !== null) release(pinnedId);
    }),
  ];
  onStop(() => hookIds.forEach((hookId) => api.hooks.off(hookId)));
  // История чата может прийти позже ответа о закреплении, и хука о ней нет.
  onStop(watch(() => api.chat.getMessages().length, apply));

  const userId = api.scene.getLoggedUserId();
  if (userId) api.socket.emit(ASK, { userId });

  return {
    /** Кнопка мастера: закрепляет титр на экране у всех или отпускает его. */
    toggle(): void {
      const id = caption.shown.value?.id;
      if (id === undefined) return;
      const isPinned = pinnedId !== id;
      if (isPinned) pin(id);
      else release(id);
      announce(id, isPinned);
    },
    /**
     * Новый титр сменил прежний. Закреплённый отпускаем у всех: новый могли получить
     * не все, и у остальных прежний остался бы навсегда.
     */
    replace(): void {
      if (pinnedId === null) return;
      const id = pinnedId;
      release(id);
      if (api.scene.isGM()) announce(id, false);
    },
  };
}
