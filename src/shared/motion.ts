let query: MediaQueryList | undefined;

/** Просит ли человек в настройках своей системы поменьше движения. Спрашивают и в каждом кадре. */
export const prefersReducedMotion = (): boolean => {
  query ??= window.matchMedia?.('(prefers-reduced-motion: reduce)');
  return query?.matches === true;
};
