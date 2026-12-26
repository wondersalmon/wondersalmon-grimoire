/**
 * Вход в окно настроек для самих функций. Отдельный файл, потому что окно знает о всех
 * функциях: импортируй они его напрямую, получилось бы кольцо.
 */
let opener: ((featureKey?: string) => void) | null = null;

/** Возвращает действие, которое убирает вход. */
export function provideSettings(open: (featureKey?: string) => void): () => void {
  opener = open;
  return () => {
    if (opener === open) opener = null;
  };
}

/** Открывает окно сразу на настройках функции. У игрока ничего не делает. */
export const openSettings = (featureKey: string): void => opener?.(featureKey);
