import type { ModuleApi, SceneToken } from './vttg';

/** Следит за выделением токенов. VTTG сообщает о нём только хуком. */
export function trackSelection(api: ModuleApi) {
  let selected: { sceneId: string; tokenIds: readonly string[] } | null = null;
  const hookId = api.hooks.on('token:selected', (sceneId, tokenIds) => {
    selected = { sceneId, tokenIds };
  });

  return {
    /** Выделенные токены открытой сцены в порядке выделения. */
    getTokens(): SceneToken[] {
      const scene = api.scene.getCurrentScene();
      if (!scene || scene.id !== selected?.sceneId) return [];
      return selected.tokenIds.flatMap((id) => scene.tokens.find((it) => it.id === id) ?? []);
    },
    stop: () => api.hooks.off(hookId),
  };
}
