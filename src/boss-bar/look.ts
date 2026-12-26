import { type Choices, COLORS } from '../shared/look';

/** Класс размера. */
const size: Choices<string> = {
  normal: '',
  large: 'qol-boss--large',
  compact: 'qol-boss--compact',
};

/** Цвет полосы, `null` — тот, что у здоровья токена. */
const color: Choices<string | null> = { token: null, ...COLORS };

const svg = (attributes: string, content: string): string =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}>${content}</svg>`,
  )}")`;

/** Тёмные разводы: частота по осям задаёт их форму, `contrast` и `shift` — густоту. */
const stains = (frequency: string, contrast: number, shift: number): string =>
  svg(
    'width="320" height="80"',
    '<filter id="n" x="0" y="0" width="100%" height="100%">' +
      `<feTurbulence type="fractalNoise" baseFrequency="${frequency}" numOctaves="4" seed="7" stitchTiles="stitch"/>` +
      `<feColorMatrix values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 ${contrast} 0 0 0 ${shift}"/></filter>` +
      '<rect width="320" height="80" opacity=".55" filter="url(#n)"/>',
  );

const scales = svg(
  'width="16" height="12"',
  '<g fill="rgba(255,255,255,.14)" stroke="rgba(0,0,0,.55)">' +
    '<circle cx="8" cy="0" r="8"/><circle cx="0" cy="6" r="8"/>' +
    '<circle cx="16" cy="6" r="8"/><circle cx="8" cy="12" r="8"/></g>',
);

/** Рисунок поверх цвета полосы: `background-image` без файлов. */
const fill: Choices<string> = {
  plain: 'none',
  blood: `linear-gradient(rgb(255 255 255 / 35%), transparent 35%, rgb(0 0 0 / 35%)), ${stains('.015 .07', 3, -1.2)}`,
  scales,
  stone: stains('.09 .13', 3.2, -1.2),
  flame: `linear-gradient(transparent 20%, rgb(255 226 110 / 85%)), ${stains('.03 .012', 4, -1.6)}`,
};

export interface BossFrame {
  className: string;
  /** Рисунок подложки, если одного CSS мало. */
  image?: string;
}

const frame: Choices<BossFrame> = {
  panel: { className: '' },
  bare: { className: 'qol-boss--bare' },
  metal: { className: 'qol-boss--metal' },
  wood: {
    className: 'qol-boss--wood',
    image: `linear-gradient(rgb(255 255 255 / 12%), rgb(0 0 0 / 30%)), ${stains('.008 .18', 2.6, -1)}`,
  },
};

export const bossLook = {
  'boss-bar-size': size,
  'boss-bar-color': color,
  'boss-bar-fill': fill,
  'boss-bar-frame': frame,
};
