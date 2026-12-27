export const MAX_COUNT = 20;

/** Что выбрано на плашке отряда. */
export interface SquadChoice {
  count: number;
  isHidden: boolean;
  isFighting: boolean;
}

export const createChoice = (): SquadChoice => ({ count: 5, isHidden: false, isFighting: true });
