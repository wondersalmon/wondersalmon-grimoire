import type { Point } from './shared/vttg';

/** За это время VTTG успевает сообщить о переносе. */
const LIFETIME = 3000;

interface Landing extends Point {
  until: number;
  /** Общий у токенов, которых перенесли одним действием. */
  operation: symbol;
  /** Место выбрали самому токену, а не подтянули его за носителем. */
  isPlaced: boolean;
}

const landings = new Map<string, Landing>();

const isSamePlace = (a: Point, b: Point): boolean =>
  Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1;

/** Отмечает, что токен переносит модуль, а не ведёт человек. */
export function markTeleport(
  tokenId: string,
  { x, y }: Point,
  operation: symbol,
  isPlaced = true,
): void {
  const now = Date.now();
  for (const [id, { until }] of landings) if (until < now) landings.delete(id);
  landings.set(tokenId, { x, y, operation, isPlaced, until: now + LIFETIME });
}

/** Куда модуль только что отправил токен. В данных сцены он может быть ещё на старом месте. */
export function getLanding(tokenId: string): Landing | null {
  const landing = landings.get(tokenId);
  return landing && Date.now() <= landing.until ? landing : null;
}

/** Токен повёл человек: прежний перенос больше не в счёт. */
export function forgetLanding(tokenId: string): void {
  landings.delete(tokenId);
}

/** Стоит ли токен там, куда его только что перенёс модуль. */
export function isTeleported({ id, x, y }: Point & { id: string }): boolean {
  const landing = getLanding(id);
  return landing !== null && isSamePlace(landing, { x, y });
}
