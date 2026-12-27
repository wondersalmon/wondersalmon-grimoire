import type { Boss } from './bosses';

type Reading = NonNullable<Boss['reading']>;

function nameDegree(share: number): string {
  if (share <= 0) return 'повержен';
  if (share < 0.25) return 'при смерти';
  if (share < 0.5) return 'тяжело ранен';
  return share < 1 ? 'ранен' : 'невредим';
}

/** Полоса словами для программ чтения с экрана. Точное число — только тем, кто видит его и на полосе. */
export function describeHealth({ resource, stateLabel, canSeeNumbers }: Reading): {
  'aria-valuenow': number;
  'aria-valuetext': string;
} {
  const { current, max, temp } = resource ?? { current: 0, max: 0, temp: 0 };
  const share = max > 0 ? Math.min(1, Math.max(0, current / max)) : 0;
  if (canSeeNumbers) {
    const extra = temp > 0 ? `, временных ${temp}` : '';
    return {
      'aria-valuenow': Math.round(share * 100),
      'aria-valuetext': `${current} из ${max}${extra}`,
    };
  }
  const rounded = Math.round(share * 4) * 25;
  // Что хорошо, а что плохо для незнакомого ресурса, не знаем: «повержен» ему не подойдёт.
  const degree = resource?.otherName ? `примерно ${rounded}%` : nameDegree(share);
  return { 'aria-valuenow': rounded, 'aria-valuetext': stateLabel || degree };
}
