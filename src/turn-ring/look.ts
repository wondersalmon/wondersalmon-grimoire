import { type Choices, COLORS } from '../shared/look';

/** Просвет между токеном и кольцом. */
const GAP = 2.5;

export interface RingStyle {
  color: string;
  width: number;
  alpha: number;
}

/** Чем рисуем: `Graphics` из Pixi на сцене или SVG в образце окна настроек. */
export interface Pen {
  poly(points: number[], close?: boolean): Pen;
  circle(x: number, y: number, radius: number): Pen;
  roundRect(x: number, y: number, width: number, height: number, radius: number): Pen;
  fill(style: { color: string; alpha?: number }): Pen;
  stroke(style: RingStyle): Pen;
}

/** Рисует кольцо вокруг токена, `half` — половина его размера. */
type DrawRing = (ring: Pen, half: number, style: RingStyle) => void;

export interface RingShape {
  draw: DrawRing;
  /** Медленно вращается. */
  isSpinning?: boolean;
}

/** За сколько миллисекунд кольцо делает полный оборот. */
export const SPIN_TIME = 40_000;

const circle = (ring: Pen, half: number, distance: number, { color, width, alpha }: RingStyle) =>
  ring.circle(half, half, half + distance + width / 2).stroke({ color, width, alpha });

const solid: DrawRing = (ring, half, style) => void circle(ring, half, GAP, style);

const double: DrawRing = (ring, half, style) => {
  const line = { ...style, width: style.width / 2 };
  circle(ring, half, GAP + style.width, line);
  circle(ring, half, GAP, line);
};

const glow: DrawRing = (ring, half, style) => {
  circle(ring, half, GAP, { ...style, width: style.width * 3, alpha: style.alpha * 0.2 });
  circle(ring, half, GAP, { ...style, width: style.width * 2, alpha: style.alpha * 0.3 });
  circle(ring, half, GAP, style);
};

const square: DrawRing = (ring, half, { color, width, alpha }) => {
  const offset = GAP + width / 2;
  const side = (half + offset) * 2;
  ring.roundRect(-offset, -offset, side, side, half / 4).stroke({ color, width, alpha });
};

/** Точки кольца подряд: пары `[угол в долях круга, радиус]`. */
const polar = (half: number, points: ReadonlyArray<readonly [number, number]>): number[] =>
  points.flatMap(([turn, radius]) => {
    const angle = turn * Math.PI * 2;
    return [half + Math.cos(angle) * radius, half + Math.sin(angle) * radius];
  });

/** Сколько штрихов шагом около `step` пикселей помещается на окружности. */
const countAround = (radius: number, step: number, least: number): number =>
  Math.max(least, Math.round((Math.PI * 2 * radius) / step));

const dashed: DrawRing = (ring, half, style) => {
  const radius = half + GAP + style.width / 2;
  const count = countAround(radius, style.width * 5, 8);
  for (let index = 0; index < count; index += 1) {
    const arc = [0, 0.15, 0.3, 0.45, 0.6].map((it) => [(index + it) / count, radius] as const);
    ring.poly(polar(half, arc), false).stroke(style);
  }
};

const spikes: DrawRing = (ring, half, style) => {
  const { color, alpha, width } = style;
  circle(ring, half, GAP, { ...style, width: width / 2 });
  const base = half + GAP + width / 2;
  const count = countAround(base, width * 4, 10);
  for (let index = 0; index < count; index += 1) {
    const tip = base + width * (index % 2 === 0 ? 2.4 : 1.4);
    const points = [
      [(index - 0.3) / count, base],
      [index / count, tip],
      [(index + 0.3) / count, base],
    ] as const;
    ring.poly(polar(half, points)).fill({ color, alpha });
  }
};

/** Высота языков пламени по кругу, чтобы они не были одинаковыми. */
const TONGUES = [1, 0.55, 0.8, 0.45, 0.95, 0.6, 0.75];

const flame: DrawRing = (ring, half, style) => {
  const { color, alpha, width } = style;
  const base = half + GAP;
  const count = countAround(base, width * 3.2, 14);
  const burn = (scale: number, opacity: number) => {
    const edge: Array<readonly [number, number]> = [];
    for (let index = 0; index < count; index += 1) {
      const height = TONGUES[index % TONGUES.length]! * width * 3 * scale;
      // Кончик сдвинут вбок, поэтому язык кажется изогнутым ветром.
      edge.push([index / count, base + width * 0.35], [(index + 0.7) / count, base + height]);
    }
    ring.poly(polar(half, edge)).fill({ color, alpha: alpha * opacity });
  };
  burn(1, 0.45);
  burn(0.6, 0.6);
  circle(ring, half, GAP, { ...style, width: width / 2 });
};

/** Знаки футарка отрезками: `x` вдоль кольца, `y` от токена наружу, обе от 0 до 1. */
const RUNES: ReadonlyArray<ReadonlyArray<readonly [number, number, number, number]>> = [
  [
    [0.2, 0, 0.2, 1],
    [0.2, 1, 0.8, 0.75],
    [0.2, 0.6, 0.8, 0.35],
  ],
  [
    [0.2, 0, 0.2, 1],
    [0.2, 0.8, 0.7, 0.5],
    [0.7, 0.5, 0.2, 0.2],
  ],
  [
    [0.5, 0, 0.5, 1],
    [0.1, 0.65, 0.5, 1],
    [0.9, 0.65, 0.5, 1],
  ],
  [
    [0.1, 0, 0.9, 1],
    [0.1, 1, 0.9, 0],
  ],
  [
    [0.2, 0, 0.2, 1],
    [0.8, 0, 0.8, 1],
    [0.2, 0.7, 0.8, 0.3],
  ],
  [
    [0.5, 0, 0.5, 1],
    [0.5, 0.5, 0.1, 1],
    [0.5, 0.5, 0.9, 1],
  ],
  [
    [0.5, 1, 0.1, 0.6],
    [0.1, 0.6, 0.5, 0.2],
    [0.5, 0.2, 0.9, 0.6],
    [0.9, 0.6, 0.5, 1],
  ],
  [
    [0.7, 1, 0.3, 0.65],
    [0.3, 0.65, 0.7, 0.35],
    [0.7, 0.35, 0.3, 0],
  ],
];

const runes: DrawRing = (ring, half, style) => {
  const line = { ...style, width: Math.max(1, style.width / 3) };
  const height = style.width * 2.2;
  const base = half + GAP + line.width * 2;
  circle(ring, half, GAP, line);
  circle(ring, half, GAP + height + line.width * 3, line);

  const count = countAround(base, height * 1.7, 8);
  for (let index = 0; index < count; index += 1) {
    // Ширина знака — чуть меньше половины его доли круга.
    const place = (x: number, y: number) =>
      [(index + x * 0.45) / count, base + y * height] as const;
    for (const [x1, y1, x2, y2] of RUNES[index % RUNES.length]!) {
      ring.poly(polar(half, [place(x1, y1), place(x2, y2)]), false).stroke(line);
    }
  }
};

const shape: Choices<RingShape> = {
  runes: { draw: runes, isSpinning: true },
  solid: { draw: solid },
  double: { draw: double },
  glow: { draw: glow },
  square: { draw: square },
  dashed: { draw: dashed },
  spikes: { draw: spikes },
  flame: { draw: flame },
};
const { blue, ...others } = COLORS;
const color: Choices<string> = { blue, ...others, white: '#ffffff' };
const width: Choices<number> = { normal: 5, thin: 3, thick: 8 };

export const ringLook = {
  'turn-ring-shape': shape,
  'turn-ring-color': color,
  'turn-ring-width': width,
};
