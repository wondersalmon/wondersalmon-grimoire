import type { Point } from '../shared/vttg';

export interface Stop extends Point {
  floorId: string;
  /** Когда токен сюда пришёл. */
  time: number;
}

/** Дальше линия всё равно нечитаема. */
const MAX_STOPS = 100;
/** Смена этажа за столько миллисекунд после остановки — часть того же перемещения. */
const SAME_MOVE = 500;
/**
 * Вернули на прежнее место так быстро — это поправка или Ctrl+Z, а не ходьба. Отличить
 * их иначе нельзя: VTTG сообщает о них как об обычном перемещении.
 */
const CORRECTION = 5000;

const isSamePlace = (a: Stop, b: Stop) => a.x === b.x && a.y === b.y && a.floorId === b.floorId;

/** Начало хода и остановки после него. Место — левый верхний угол токена. */
export interface Route {
  readonly start: Stop;
  readonly stops: readonly Stop[];
  /** Токен пришёл в `point`. */
  addStop(point: Point, floorId: string): void;
  /**
   * `token:moved` приходит раньше, чем меняются данные сцены, поэтому этаж остановки
   * уточняем здесь. Токен сменил этаж на месте — это ещё одна остановка.
   */
  changeFloor(floorId: string): void;
}

export function createRoute(point: Point, floorId: string): Route {
  const start: Stop = { x: point.x, y: point.y, floorId, time: Date.now() };
  const stops: Stop[] = [];
  /** Последняя поправка: этаж мог смениться, и тогда это не она. */
  let dropped: Stop[] = [];

  /** Дошёл обратно — путь складывается, а поправку и подъём на месте убираем. */
  function dropCorrection(): void {
    const [before, last, now] = [start, ...stops].slice(-3);
    if (!before || !last || !now || !isSamePlace(before, now)) return;
    const isOnSpot = last.x === now.x && last.y === now.y;
    if (!isOnSpot && now.time - last.time > CORRECTION) return;
    dropped = stops.splice(-2);
    // Следующий Ctrl+Z подряд — тоже поправка.
    const left = stops.at(-1);
    if (left) left.time = now.time;
  }

  return {
    start,
    stops,
    addStop({ x, y }, on) {
      const stop = { x, y, floorId: on, time: Date.now() };
      if (stops.length >= MAX_STOPS || isSamePlace(stops.at(-1) ?? start, stop)) return;
      stops.push(stop);
      dropped = [];
      dropCorrection();
    },
    changeFloor(to) {
      if (Date.now() - (dropped.at(-1)?.time ?? 0) < SAME_MOVE) stops.push(...dropped);
      dropped = [];
      const last = stops.at(-1);
      const { x, y, floorId: from } = last ?? start;
      if (from === to) return;
      if (last && Date.now() - last.time < SAME_MOVE) last.floorId = to;
      else if (stops.length < MAX_STOPS) stops.push({ x, y, floorId: to, time: Date.now() });
      dropCorrection();
    },
  };
}
