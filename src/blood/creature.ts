export const DEFAULT_KIND = 'humanoid';

interface Kind {
  color: number;
  /** Начала и части названий типа в разных системах, строчными буквами. */
  names: readonly string[];
}

/** Цвет крови по типу существа. Порядок важен: берётся первое совпадение. */
const KINDS: Readonly<Record<string, Kind>> = {
  aberration: { color: 0xa22fbf, names: ['aberration', 'аберраци'] },
  celestial: { color: 0x5aa9cf, names: ['celestial', 'небожител', 'целестиал'] },
  construct: { color: 0x5c4a37, names: ['construct', 'конструкт'] },
  dragon: { color: 0x6b0f0f, names: ['dragon', 'дракон'] },
  elemental: { color: 0x757575, names: ['elemental', 'элементал'] },
  fey: { color: 0xa8e045, names: ['fey', 'фея', 'феи', 'фей'] },
  fiend: { color: 0xb52048, names: ['fiend', 'исчади'] },
  giant: { color: 0x552020, names: ['giant', 'великан'] },
  monstrosity: { color: 0x800a0a, names: ['monstrosity', 'чудовищ', 'монстр'] },
  ooze: { color: 0xee9012, names: ['ooze', 'слиз'] },
  plant: { color: 0x1c5c0c, names: ['plant', 'растени'] },
  undead: { color: 0x430808, names: ['undead', 'нежить'] },
  [DEFAULT_KIND]: { color: 0xa01515, names: [] },
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** Тип бывает строкой, списком признаков или объектом вроде `{ value: 'undead' }`. */
function readNames(value: unknown): string[] {
  if (typeof value === 'string') return [value.toLowerCase()];
  if (Array.isArray(value)) return value.flatMap(readNames);
  return isRecord(value) ? [value.value, value.name].flatMap(readNames) : [];
}

/**
 * Определяет тип крови существа. Общего поля с типом у систем нет, поэтому
 * проверяем места, где его обычно хранят. Не нашли — обычная красная кровь.
 */
export function readKind(entity: unknown): string {
  const system = isRecord(entity) && isRecord(entity.system) ? entity.system : {};
  const details = isRecord(system.details) ? system.details : {};
  const species = isRecord(system.species) ? system.species : {};
  const names = [system.type, system.creatureType, details.type, species.creatureType].flatMap(
    readNames,
  );

  const match = Object.entries(KINDS).find(([, kind]) =>
    kind.names.some((part) => names.some((name) => name.includes(part))),
  );
  return match?.[0] ?? DEFAULT_KIND;
}

export function colorOf(kind: string): number {
  return (Object.hasOwn(KINDS, kind) ? KINDS[kind] : KINDS[DEFAULT_KIND])!.color;
}
