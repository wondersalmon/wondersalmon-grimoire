import type { ModuleApi, TokenDecorationContext } from './vttg';

export interface TokenHandlers {
  onCreate?(context: TokenDecorationContext): void;
  onUpdate?(context: TokenDecorationContext): void;
  /** Токен убрали. При смене сцены VTTG об этом не сообщает. */
  onRemove?(context: TokenDecorationContext): void;
}

/** Украшения токенов открытой сцены по id: только через них видно размер токена и его существо. */
export function trackTokens(
  api: ModuleApi,
  onStop: (cleanup: () => void) => void,
  id: string,
  { onCreate, onUpdate, onRemove }: TokenHandlers = {},
): ReadonlyMap<string, TokenDecorationContext> {
  const contexts = new Map<string, TokenDecorationContext>();
  api.canvas.registerTokenDecoration({
    id,
    create(context) {
      for (const [tokenId, { sceneId }] of contexts) {
        if (sceneId !== context.sceneId) contexts.delete(tokenId);
      }
      contexts.set(context.tokenId, context);
      onCreate?.(context);
      return () => {
        // Новое украшение VTTG может создать раньше, чем уберёт старое.
        if (contexts.get(context.tokenId) !== context) return;
        contexts.delete(context.tokenId);
        onRemove?.(context);
      };
    },
    ...(onUpdate && { update: onUpdate }),
  });
  onStop(() => api.canvas.unregisterTokenDecoration(id));
  return contexts;
}
