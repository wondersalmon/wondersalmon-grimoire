import type { ModuleApi, Point, SceneToken } from './vttg';
import { trackTokenSizes } from './tokenSizes';

/** Запас, после которого VTTG точно закончил рисовать перенос. */
export const REDRAW_DELAY = 1500;
/** Плавно VTTG ведёт токен примерно 90 мс на клетку. */
const STEP_DURATION = 120;

interface Redraw {
  tokenIds: Set<string>;
  at: number;
  timer?: ReturnType<typeof setTimeout>;
}

interface MoveOptions {
  /** `false` — перенести сразу, без движения по карте. */
  animate: boolean;
  /** Этаж назначения, если он другой. */
  floorId?: string;
}

/**
 * Переставляет токены по левому верхнему углу. Из токенов, перенесённых
 * подряд с `animate: false`, VTTG 1.0.137 перерисовывает только первый: остальные видны на
 * старом месте, хотя данные верны. Плавный перенос рисуется у всех, но новый посреди
 * движения — нет. Поэтому, когда токены доедут, ставим их туда же ещё раз.
 */
export function createTokenMover(api: ModuleApi, decorationId: string) {
  const sizes = trackTokenSizes(api, decorationId);
  /** Кого и когда перерисовать, по сценам. */
  const pending = new Map<string, Redraw>();

  function getDuration(token: SceneToken, corner: Point): number {
    const cellSize = api.scene.getCurrentScene()?.gridSettings?.cellSize ?? 50;
    return (Math.hypot(corner.x - token.x, corner.y - token.y) / cellSize) * STEP_DURATION;
  }

  function redraw(sceneId: string, tokenIds: ReadonlySet<string>): void {
    pending.delete(sceneId);
    const scene = api.scene.getCurrentScene();
    const tokens = scene?.id === sceneId ? scene.tokens : [];
    for (const token of tokens.filter(({ id }) => tokenIds.has(id))) {
      try {
        api.tokens.move(sceneId, token.id, sizes.toCenter(token, token), { animate: false });
      } catch (error) {
        console.error(`[${api.moduleId}] Токен не перерисовался`, error);
      }
    }
  }

  return {
    getSize: sizes.getSize,
    move(sceneId: string, token: SceneToken, corner: Point, options: MoveOptions): void {
      const duration = options.animate ? getDuration(token, corner) : 0;
      api.tokens.move(sceneId, token.id, sizes.toCenter(token, corner), options);
      const later = pending.get(sceneId) ?? { tokenIds: new Set<string>(), at: 0 };
      pending.set(sceneId, later);
      later.tokenIds.add(token.id);
      later.at = Math.max(later.at, Date.now() + duration + REDRAW_DELAY);
      clearTimeout(later.timer);
      later.timer = setTimeout(() => redraw(sceneId, later.tokenIds), later.at - Date.now());
    },
    stop(): void {
      pending.forEach(({ timer }) => clearTimeout(timer));
      sizes.stop();
    },
  };
}
