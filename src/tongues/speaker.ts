import { shallowRef } from 'vue';

import { listen } from '../shared/scope';
import type { ModuleApi } from '../shared/vttg';

/**
 * За кого сейчас говорит пользователь. Напрямую VTTG этого не сообщает, поэтому
 * между сообщениями судим по выделенному токену и открытому листу. Точный ответ
 * приходит с самим сообщением, им и поправляют `id`.
 */
export function trackSpeaker(
  api: ModuleApi,
  onStop: (cleanup: () => void) => void,
  onChange: () => void,
) {
  const id = shallowRef<string | null>(null);

  function set(next: string | null): void {
    if (next === id.value) return;
    id.value = next;
    onChange();
  }

  listen(api, onStop, 'token:selected', (_sceneId, tokenIds) => {
    if (tokenIds.length > 1) return;
    const tokens = api.scene.getCurrentScene()?.tokens ?? [];
    set(tokens.find((it) => it.id === tokenIds[0])?.actorId ?? null);
  });
  listen(api, onStop, 'render:actor-sheet', set);

  return { id };
}
