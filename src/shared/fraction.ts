/** Заполненность полосы от 0 до 1. */
export function fraction(value: number, min: number, max: number): number {
  if (!(max > min)) return 0;
  return Math.min(1, Math.max(0, (value - min) / (max - min)));
}

/** Ширина заполненной части полосы для CSS. */
export function fillWidth(value: number, min: number, max: number): string {
  return `${fraction(value, min, max) * 100}%`;
}
