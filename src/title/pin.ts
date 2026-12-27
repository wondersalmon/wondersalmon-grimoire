import { watch } from 'vue';

import type { Caption } from '../shared/caption/caption';
import { isText } from '../shared/guards';
import { reportFailure } from '../shared/report';
import { listen } from '../shared/scope';
import type { ModuleApi } from '../shared/vttg';

const KEY = 'pinned-title';

const readId = (value: unknown): string | null => (isText(value, 100) ? value : null);

/**
 * Закрепление титра у всех. В настройке мира лежит id сообщения чата: меняет её только
 * мастер, а прочитает и тот, кто зашёл позже. Текст каждый берёт из своего чата, поэтому
 * титр шёпотом посторонние не увидят.
 */
export function createPin(
  api: ModuleApi,
  onStop: (cleanup: () => void) => void,
  caption: Caption,
  /** Текст титра из чата. `null` — такого титра нет или он этому участнику не виден. */
  findText: (messageId: string) => string | null,
) {
  let pinnedId = readId(api.settings.get(KEY));

  /** Показывает закреплённый титр, как только его сообщение есть в чате. */
  function apply(): void {
    if (pinnedId === null) return;
    const { value: shown } = caption.shown;
    if (shown?.id === pinnedId && shown.duration === null && !shown.isLeaving) return;
    const text = findText(pinnedId);
    if (text !== null) caption.pin(pinnedId, text);
  }

  function follow(id: string | null): void {
    const before = pinnedId;
    pinnedId = id;
    if (before !== null && before !== id) caption.release(before);
    apply();
  }

  /** Закрепляет у всех. Себе показывает сразу, а при отказе возвращает, как было. */
  async function save(id: string | null): Promise<void> {
    const before = pinnedId;
    follow(id);
    try {
      await api.settings.set(KEY, id ?? '');
    } catch (error) {
      reportFailure(api, 'Закрепление титра не сохранилось', error);
      if (pinnedId === id) follow(before);
    }
  }

  function release(): void {
    if (pinnedId === null) return;
    if (api.scene.isGM()) void save(null);
    else follow(null);
  }

  onStop(api.settings.onChange(KEY, (value) => follow(readId(value))));
  listen(api, onStop, 'chat:message-deleted', (messageId) => {
    if (messageId === pinnedId) release();
  });
  listen(api, onStop, 'chat:cleared', release);
  // История чата может прийти позже настройки, и хука о ней нет.
  onStop(watch(() => api.chat.getMessages().length, apply, { immediate: true }));

  return {
    apply,
    /** Кнопка мастера: закрепляет титр на экране у всех или отпускает его. */
    toggle(): void {
      const id = caption.shown.value?.id;
      if (id !== undefined) void save(pinnedId === id ? null : id);
    },
    /**
     * Новый титр сменил прежний. Закреплённый отпускаем у всех: новый могли получить
     * не все, и у остальных прежний остался бы навсегда.
     */
    replace: release,
  };
}
