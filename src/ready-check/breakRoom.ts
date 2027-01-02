import { shallowRef } from 'vue';

import { withCleanups } from '../shared/scope';
import type { ModuleApi } from '../shared/vttg';
import { createBreakCountdown } from './breakCountdown';
import { createBreakMark } from './breakMark';
import { createGamePause } from './gamePause';
import { findPortrait } from './portrait';
import {
  type Answer,
  type BreakState,
  type Hello,
  type Mark,
  MAX_PEOPLE,
  type Person,
  readAnswer,
  readHello,
  readState,
  type Status,
} from './protocol';
import { createWorldPause } from './worldPause';

/** Перерыв на этом клиенте: время пересчитано на свои часы. */
interface Break {
  id: string;
  revision: number;
  startedAt: number;
  endsAt: number | null;
  people: readonly Person[];
}

/** Насколько чужая правка может обогнать копию мастера: больше — подделка. */
const MAX_LEAP = 100;
/** Столько миллисекунд после загрузки мастер ждёт, что ему вернут перерыв. */
export const RESTORE_TIMEOUT = 5000;

/**
 * Держит перерыв одинаковым у всех. Начинает и заканчивает его запись мастера в
 * настройке мира, см. `breakMark.ts`. Там же, в своей настройке, лежит отсчёт, см.
 * `breakCountdown.ts`. Отметки идут сокетом: игроки присылают ответы, а мастер рассылает
 * состояние целиком. Копия есть у каждого, поэтому мастер после перезагрузки страницы
 * получает перерыв обратно.
 */
export function createBreakRoom(api: ModuleApi, me: { userId: string; name: string }) {
  const current = shallowRef<Break | null>(null);
  /** Своя отметка, которую мастер ещё не подтвердил. */
  const pending = shallowRef<Status | null>(null);
  /** Всё, что отправили с тех пор: подтверждение прежней отметки новую не отменяет. */
  const sent = new Set<Status>();
  const settle = () => {
    pending.value = null;
    sent.clear();
  };
  const isGM = api.scene.isGM();
  const hello: Hello = { ...me, isGM };
  const pause = createGamePause();
  const worldPause = isGM ? createWorldPause(api) : null;

  function send(to?: string[]): void {
    const state = current.value;
    if (!state) return;
    const payload: BreakState = {
      id: state.id,
      revision: state.revision,
      elapsed: Date.now() - state.startedAt,
      people: [...state.people],
    };
    api.socket.emit('break:state', payload, to && { to });
  }

  /** Правка мастера: новое состояние уходит всем. */
  function changePeople(people: readonly Person[]): void {
    if (!current.value) return;
    current.value = { ...current.value, people, revision: current.value.revision + 1 };
    send();
  }

  function setPerson({ userId, name, status }: Omit<Person, 'avatar'>): void {
    const people = current.value?.people ?? [];
    const isKnown = people.some((it) => it.userId === userId);
    if (!isKnown && people.length >= MAX_PEOPLE) return;
    if (isKnown) {
      changePeople(people.map((it) => (it.userId === userId ? { ...it, status } : it)));
      return;
    }
    const avatar = findPortrait(api, userId);
    const person = { userId, name, status, ...(avatar && { avatar }) };
    changePeople([...people, person]);
  }

  function sendAnswer(): void {
    if (!current.value || !pending.value) return;
    const answer: Answer = { breakId: current.value.id, ...me, status: pending.value };
    api.socket.emit('break:answer', answer, { to: 'gm' });
  }

  function accept(payload: unknown): void {
    const state = readState(payload);
    if (!state || !mark.isActive(state.id)) return;
    const { id, revision, elapsed, people } = state;
    const mine = current.value;
    if (mine && (mine.id !== id || mine.revision >= revision)) return;
    if (mine && isGM && revision - mine.revision > MAX_LEAP) return;

    const startedAt = Date.now() - elapsed;
    current.value = { id, revision, startedAt, endsAt: countdown.endOf(id), people };
    // Мастер принял отметку или поставил свою: прежнюю больше не повторяем.
    const findMine = (list: readonly Person[] = []) =>
      list.find((it) => it.userId === me.userId)?.status;
    const [before, after] = [findMine(mine?.people), findMine(people)];
    const isChangedByGm = !!before && !!after && before !== after && !sent.has(after);
    if (after === pending.value || isChangedByGm) settle();
    if (!isGM && !mine) pause.start();
    // Мастер вернулся: пока его не было, кто-то мог остаться без перерыва.
    if (isGM && !mine) send();
    // Мастер позвал всех: сообщаем, что мы здесь.
    if (!isGM && !people.some((it) => it.userId === me.userId)) {
      api.socket.emit('break:hello', hello, { to: 'gm' });
    }
  }

  function greet(payload: unknown): void {
    const guest = readHello(payload);
    if (!guest || !current.value) return;
    if (isGM && !guest.isGM && !current.value.people.some((it) => it.userId === guest.userId)) {
      setPerson({ userId: guest.userId, name: guest.name, status: 'waiting' });
    } else if (isGM || guest.isGM) {
      send([guest.userId]);
      // Мастера не было, когда мы отвечали. Перерыв он получил строкой выше.
      if (!isGM) sendAnswer();
    }
  }

  function takeAnswer(payload: unknown): void {
    const answer = readAnswer(payload);
    if (isGM && answer && answer.breakId === current.value?.id) setPerson(answer);
  }

  function follow(next: Mark | null): void {
    const mine = current.value;
    if (mine && !mark.isActive(mine.id)) {
      const isReplaced = !!next && next.id !== mine.id && !next.isOver;
      current.value = null;
      settle();
      pause.end(next?.id === mine.id && next.isPaused);
      if (isReplaced) worldPause?.handOver(mine.id, next.id);
      else worldPause?.end(mine.id);
    }
    // Состояние могло прийти раньше записи или мимо нас: просим его ещё раз.
    if (next && !next.isOver && !current.value) api.socket.emit('break:hello', hello);
  }

  function followCountdown(): void {
    const mine = current.value;
    if (mine) current.value = { ...mine, endsAt: countdown.endOf(mine.id) };
  }

  let mark!: ReturnType<typeof createBreakMark>;
  let countdown!: ReturnType<typeof createBreakCountdown>;
  /** Начало перерыва, которое ещё записывается. */
  let opening: Promise<unknown> = Promise.resolve();
  const stop = withCleanups((onStop) => {
    onStop(() => worldPause?.stop());
    onStop(pause.stop);
    countdown = createBreakCountdown(api, onStop, followCountdown);
    mark = createBreakMark(api, onStop, follow);
    const lostTimer = setTimeout(() => {
      const known = mark.get();
      // Перерыв могли закончить без нас или вернуть его некому: пауза не должна остаться.
      worldPause?.releaseLost(current.value?.id);
      if (isGM && known && !known.isOver && !current.value && !mark.isSaving()) {
        void mark.save({ ...known, isOver: true }, 'Прошлый перерыв не закончился');
      }
    }, RESTORE_TIMEOUT);
    onStop(() => clearTimeout(lostTimer));
    onStop(api.socket.on('break:state', accept));
    onStop(api.socket.on('break:hello', greet));
    onStop(api.socket.on('break:answer', takeAnswer));
    // Вошли или перезагрузили страницу посреди перерыва.
    api.socket.emit('break:hello', hello);
  });

  return {
    current,
    pending,
    isGM,
    userId: me.userId,
    async open(): Promise<void> {
      if (current.value || mark.isSaving()) return;
      const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      current.value = { id, revision: 0, startedAt: Date.now(), endsAt: null, people: [] };
      // Не записалось — `follow` уберёт перерыв, которого в мире нет.
      opening = mark.save({ id, isOver: false, isPaused: false }, 'Перерыв не начался');
      send();
      worldPause?.start(id);
      await opening;
    },
    /** Свой ответ, а у мастера — ответ любого участника. */
    answer(status: Status, person = me): void {
      if (!current.value) return;
      if (isGM) {
        setPerson({ ...person, status });
        return;
      }
      pending.value = status;
      sent.add(status);
      sendAnswer();
    },
    setCountdown(minutes: number | null): void {
      if (!isGM || !current.value) return;
      void countdown.set(current.value.id, minutes === null ? null : minutes * 60_000);
    },
    async close(): Promise<void> {
      // Передумали сразу: пока начало не записалось, заканчивать нечего.
      await opening;
      if (!current.value || mark.isSaving()) return;
      const isPaused = worldPause?.isPausedByGm() ?? false;
      const ending = { id: current.value.id, isOver: true, isPaused };
      await mark.save(ending, 'Перерыв не закончился');
    },
    stop,
  };
}

export type BreakRoom = ReturnType<typeof createBreakRoom>;
