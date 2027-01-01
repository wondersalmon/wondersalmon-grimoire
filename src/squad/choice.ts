export const MAX_COUNT = 20;
const DEFAULT_COUNT = 5;

/** Число из памяти вкладки. */
export function readCount(saved: string | null): number {
  const count = Number(saved);
  return Number.isInteger(count) && count >= 1 && count <= MAX_COUNT ? count : DEFAULT_COUNT;
}

/** Что выбрано на плашке отряда. */
export interface SquadChoice {
  count: number;
  isHidden: boolean;
  isFighting: boolean;
}

export const createChoice = (count: number, isFighting: boolean): SquadChoice => ({
  count,
  isHidden: false,
  isFighting,
});
