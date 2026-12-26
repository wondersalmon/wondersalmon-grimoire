import { type Choices, COLORS } from '../shared/look';

/** Шрифты с кириллицей, которые обычно уже есть на устройстве игрока. */
const font: Choices<string> = {
  serif: 'var(--qol-heading)',
  sans: "'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
  poster: "Impact, 'Arial Narrow', sans-serif",
};

/** Во сколько раз крупнее обычного. */
const size: Choices<number> = { normal: 1, small: 0.7, large: 1.35 };

/** Цвет текста и черты под ним, `null` — белый текст с коралловой чертой. */
const color: Choices<string | null> = { white: null, ...COLORS };

/** Класс фона. */
const background: Choices<string> = {
  spot: 'qol-title--spot',
  band: 'qol-title--band',
  full: 'qol-title--full',
};

/** Сколько миллисекунд надпись на экране. */
const time: Choices<number> = { normal: 7000, short: 4000, long: 10_000, longest: 15_000 };

export const titleLook = {
  'title-font': font,
  'title-size': size,
  'title-color': color,
  'title-background': background,
  'title-time': time,
};
