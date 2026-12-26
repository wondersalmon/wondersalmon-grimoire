import type { ModuleApi, Point, SceneToken, TokenDecorationContext } from './shared/vttg';

/** Узнаёт размер токенов: VTTG отдаёт его только украшению токена. */
export function trackTokenSizes(api: ModuleApi, decorationId: string) {
  const contexts = new Map<string, TokenDecorationContext>();
  api.canvas.registerTokenDecoration({
    id: decorationId,
    create(context) {
      contexts.set(context.tokenId, context);
      return () => {
        if (contexts.get(context.tokenId) === context) contexts.delete(context.tokenId);
      };
    },
  });

  const getSize = (tokenId: string): number =>
    contexts.get(tokenId)?.getSize() ?? api.scene.getCurrentScene()?.gridSettings?.cellSize ?? 50;

  return {
    /** Сторона токена в пикселях сцены. */
    getSize,
    /** `tokens.move` ждёт центр токена, а в данных сцены лежит его левый верхний угол. */
    toCenter({ id }: SceneToken, { x, y }: Point): Point {
      const half = getSize(id) / 2;
      return { x: x + half, y: y + half };
    },
    stop: () => api.canvas.unregisterTokenDecoration(decorationId),
  };
}
