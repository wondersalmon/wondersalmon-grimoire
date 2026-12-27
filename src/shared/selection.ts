import type { ModuleApi, SceneToken } from './vttg';

interface Selection {
  sceneId: string;
  tokenIds: readonly string[];
}

/** Выделение, за которым модуль следит с самого запуска. */
const remembered = new WeakMap<ModuleApi, { selected: Selection | null }>();

function follow(api: ModuleApi) {
  const state: { selected: Selection | null } = { selected: null };
  const hookId = api.hooks.on('token:selected', (sceneId, tokenIds) => {
    state.selected = { sceneId, tokenIds };
  });
  return { state, stop: () => api.hooks.off(hookId) };
}

/**
 * Следит за выделением, пока работает модуль. VTTG сообщает о нём только хуком, и
 * функция, которую включили позже, иначе не знала бы, что уже выделено.
 */
export function rememberSelection(api: ModuleApi): () => void {
  const { state, stop } = follow(api);
  remembered.set(api, state);
  return () => {
    remembered.delete(api);
    stop();
  };
}

/** Выделение токенов для функции. Без общей слежки следит само. */
export function trackSelection(api: ModuleApi) {
  const shared = remembered.get(api);
  const { state, stop } = shared ? { state: shared, stop: () => {} } : follow(api);

  return {
    /** Выделенные токены открытой сцены в порядке выделения. */
    getTokens(): SceneToken[] {
      const { selected } = state;
      const scene = api.scene.getCurrentScene();
      if (!scene || scene.id !== selected?.sceneId) return [];
      return selected.tokenIds.flatMap((id) => scene.tokens.find((it) => it.id === id) ?? []);
    },
    stop,
  };
}
