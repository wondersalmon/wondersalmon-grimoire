import { withCleanups } from './scope';
import { type TokenHandlers, trackTokens } from './tokenContexts';
import type { ModuleApi, Point, SceneToken, TokenDecorationContext } from './vttg';

/** Узнаёт размер токенов: VTTG отдаёт его только украшению токена. */
export function trackTokenSizes(api: ModuleApi, decorationId: string, handlers?: TokenHandlers) {
  let contexts!: ReadonlyMap<string, TokenDecorationContext>;
  const stop = withCleanups(
    (onStop) => (contexts = trackTokens(api, onStop, decorationId, handlers)),
  );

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
    stop,
  };
}
