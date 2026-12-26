import type { PixiGraphics } from '../shared/vttg';
import type { Place } from './memory';

const BODY = 0xdfe6ff;
const EYES = 0x1b2036;
const ARC_STEPS = 16;

/** Контур привидения в долях стороны токена: купол и волнистый подол. */
const OUTLINE: ReadonlyArray<readonly [number, number]> = [
  ...Array.from({ length: ARC_STEPS + 1 }, (_, step) => {
    const angle = Math.PI * (1 + step / ARC_STEPS);
    return [0.5 + 0.3 * Math.cos(angle), 0.44 + 0.3 * Math.sin(angle)] as const;
  }),
  [0.8, 0.86],
  [0.7, 0.77],
  [0.6, 0.86],
  [0.5, 0.77],
  [0.4, 0.86],
  [0.3, 0.77],
  [0.2, 0.86],
];

export function drawGhost(graphics: PixiGraphics, { x, y, size }: Place): void {
  graphics
    .poly(OUTLINE.flatMap(([dx, dy]) => [x + dx * size, y + dy * size]))
    .fill({ color: BODY, alpha: 0.45 })
    .stroke({ color: BODY, width: Math.max(2, size / 25), alpha: 0.9 });
  for (const dx of [0.39, 0.61]) {
    graphics.circle(x + dx * size, y + 0.44 * size, size * 0.05).fill({ color: EYES, alpha: 0.8 });
  }
}
