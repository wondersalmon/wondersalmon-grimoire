export interface Splat {
  /** Контур лужи: x1, y1, x2, y2… относительно центра. */
  pool: number[];
  drops: Array<{ x: number; y: number; radius: number }>;
}

const POINTS = 96;
const SPIKES = 9;
const DROPS = 12;

export function hash(text: string): number {
  let state = 2166136261;
  for (const char of text) state = Math.imul(state ^ char.codePointAt(0)!, 16777619);
  return state >>> 0;
}

/** Псевдослучайные числа от 0 до 1: у всех участников пятно одинаковое. */
function createRandom(seed: string): () => number {
  let state = hash(seed);

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** Лужа с неровным краем, потёками и брызгами вокруг. Капли не дальше полутора радиусов. */
export function createSplat(seed: string, radius: number): Splat {
  const random = createRandom(seed);
  const waves = [2, 3, 5, 7].map((count) => ({
    count,
    height: (0.05 + random() * 0.13) / Math.sqrt(count / 2),
    shift: random() * Math.PI * 2,
  }));

  const spikes = Array.from({ length: SPIKES }, (_, index) => ({
    angle: ((index + random() * 0.8) / SPIKES) * Math.PI * 2,
    height: 0.1 + random() * 0.4,
    sharpness: 40 + random() * 160,
  }));

  const pool: number[] = [];
  for (let index = 0; index < POINTS; index += 1) {
    const angle = (index / POINTS) * Math.PI * 2;
    const body = waves.reduce(
      (sum, { count, height, shift }) => sum + height * Math.sin(angle * count + shift),
      0.8,
    );
    const spike = spikes.reduce(
      (sum, it) => sum + it.height * Math.exp(it.sharpness * (Math.cos(angle - it.angle) - 1)),
      0,
    );
    const edge = Math.min(body + spike, 1.4);
    pool.push(Math.cos(angle) * edge * radius, Math.sin(angle) * edge * radius);
  }

  const drops = Array.from({ length: DROPS }, () => {
    const angle = random() * Math.PI * 2;
    const distance = radius * (1.05 + random() * 0.35);
    return {
      x: Math.cos(angle) * distance,
      y: Math.sin(angle) * distance,
      radius: radius * (0.02 + random() * 0.08),
    };
  });

  return { pool, drops };
}
