/** Просит ли человек в настройках своей системы поменьше движения. */
export const prefersReducedMotion = (): boolean =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
