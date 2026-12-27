/**
 * Имя без номера в конце: отряд можно собрать и по одной из прежних копий.
 * Длинное число скорее часть имени, как у «Модели 2000».
 */
export const toBaseName = (name: string): string => name.trim().replace(/\s+\d{1,3}$/, '');

/** Следующий свободный номер среди существ с тем же именем. */
export function findNextNumber(baseName: string, taken: readonly string[]): number {
  const numbers = taken.flatMap((name) => {
    const [, base, number] = /^(.*?)\s+(\d+)$/.exec(name.trim()) ?? [];
    return base === baseName ? Number(number) : [];
  });
  return Math.max(0, ...numbers) + 1;
}
