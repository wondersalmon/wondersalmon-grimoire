import type { ModuleApi, Point, SceneToken } from './shared/vttg';
import { trackTokenSizes } from './tokenSizes';

/** Запас, после которого VTTG точно закончил рисовать перенос. */
export const REDRAW_DELAY = 1500;
/** Плавно VTTG ведёт токен примерно 90 мс на клетку. */
const STEP_DURATION = 120;

interface MoveOptions {
  /** `false` — перенести сразу, без движения по карте. */
  animate: boolean;
  /** Этаж назначения, если он другой. */
  floorId?: string;
}

/**
 * Переставляет токены по левому верхнему углу. VTTG 1.0.137 перерисовывает только
 * первый из токенов, перенесённых подряд: остальные до перезагрузки видны на старом
 * месте, хотя данные верны. Перенос посреди движения она тоже не рисует. Поэтому,
 * когда токены доедут, ставим их туда же ещё раз.
 */
export function createTokenMover(api: ModuleApi, decorationId: string) {
  const sizes = trackTokenSizes(api, decorationId);
  const pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let redrawAt = 0;

  function getDuration(token: SceneToken, corner: Point): number {
    const cellSize = api.scene.getCurrentScene()?.gridSettings?.cellSize ?? 50;
    return (Math.hypot(corner.x - token.x, corner.y - token.y) / cellSize) * STEP_DURATION;
  }

  function redraw(sceneId: string): void {
    const scene = api.scene.getCurrentScene();
    const tokens = scene?.id === sceneId ? scene.tokens : [];
    for (const token of tokens.filter(({ id }) => pending.has(id))) {
      try {
        api.tokens.move(sceneId, token.id, sizes.toCenter(token, token), { animate: false });
      } catch (error) {
        console.error(`[${api.moduleId}] Токен не перерисовался`, error);
      }
    }
    pending.clear();
  }

  return {
    getSize: sizes.getSize,
    move(sceneId: string, token: SceneToken, corner: Point, options: MoveOptions): void {
      const duration = options.animate ? getDuration(token, corner) : 0;
      api.tokens.move(sceneId, token.id, sizes.toCenter(token, corner), options);
      pending.add(token.id);
      redrawAt = Math.max(redrawAt, Date.now() + duration + REDRAW_DELAY);
      clearTimeout(timer);
      timer = setTimeout(() => redraw(sceneId), redrawAt - Date.now());
    },
    stop(): void {
      clearTimeout(timer);
      sizes.stop();
    },
  };
}
