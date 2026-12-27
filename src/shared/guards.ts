/** Проверки чужих данных: настроек, чата и сокета. */

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** Непустая строка не длиннее `maxLength`. */
export const isText = (value: unknown, maxLength = Infinity): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= maxLength;

/** Разбирает JSON из настройки или памяти браузера. `undefined` — там не JSON. */
export function parseJson(value: unknown): unknown {
  if (typeof value !== 'string' || value === '') return undefined;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}
