import { shallowRef } from 'vue';

import { withCleanups } from '../shared/scope';
import type { ModuleApi } from '../shared/vttg';
import { createGamePause } from './gamePause';
import { findPortrait, isWorldFile } from './portrait';
import {
  type Answer,
  type BreakState,
  type Ending,
  type Hello,
  MAX_PEOPLE,
  type Person,
  readAnswer,
  readEnding,
  readHello,
  readState,
  type Status,
} from './protocol';
import { createWorldPause } from './worldPause';

/** Перерыв на этом клиенте: время пересчитано на свои часы. */
export interface Break {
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
 * Держит перерыв одинаковым у всех. Правит его только мастер: игроки присылают
 * ответы, а он рассылает состояние целиком. Копия есть у каждого, поэтому мастер
 * после перезагрузки страницы получает перерыв обратно.
 */
export function createBreakRoom(api: ModuleApi, me: { userId: string; name: string }) {
  const current = shallowRef<Break | null>(null);
  const isGM = api.scene.isGM();
  const hello: Hello = { ...me, isGM };
  const pause = createGamePause();
  const worldPause = isGM ? createWorldPause(api) : null;
  /** Закрытые перерывы: их запоздалые копии ещё могут прийти. */
  const closed = new Set<string>();

  function send(to?: string[]): void {
    const state = current.value;
    if (!state) return;
    const now = Date.now();
    const payload: BreakState = {
      id: state.id,
      revision: state.revision,
      elapsed: now - state.startedAt,
      remaining: state.endsAt === null ? null : state.endsAt - now,
      people: [...state.people],
    };
    api.socket.emit('break:state', payload, to && { to });
  }

  /** Правка мастера: новое состояние уходит всем. */
  function change(patch: Partial<Pick<Break, 'people' | 'endsAt'>>): void {
    if (!current.value) return;
    current.value = { ...current.value, ...patch, revision: current.value.revision + 1 };
    send();
  }

  function setPerson({ userId, name, status }: Omit<Person, 'avatar'>): void {
    const people = current.value?.people ?? [];
    const isKnown = people.some((it) => it.userId === userId);
    if (!isKnown && people.length >= MAX_PEOPLE) return;
    if (isKnown) {
      change({ people: people.map((it) => (it.userId === userId ? { ...it, status } : it)) });
      return;
    }
    const avatar = findPortrait(api, userId);
    const person = { userId, name, status, ...(isWorldFile(avatar) && { avatar }) };
    change({ people: [...people, person] });
  }

  function accept(payload: unknown): void {
    const state = readState(payload);
    if (!state || closed.has(state.id)) return;
    const { id, revision, elapsed, remaining, people } = state;
    const now = Date.now();
    const mine = current.value;
    if (mine?.id === id) {
      if (mine.revision >= revision) return;
      if (isGM && revision - mine.revision > MAX_LEAP) return;
    } else if (mine && (isGM || now - elapsed <= mine.startedAt)) {
      // Правит мастер, чужим перерывом его не подменить. Игроку верен начатый позже.
      return;
    }

    const endsAt = remaining === null ? null : now + remaining;
    current.value = { id, revision, startedAt: now - elapsed, endsAt, people };
    if (!isGM && mine?.id !== id) pause.start();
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
    }
  }

  function takeAnswer(payload: unknown): void {
    const answer = readAnswer(payload);
    if (isGM && answer && answer.breakId === current.value?.id) setPerson(answer);
  }

  function end(id: string, isPaused: boolean): void {
    closed.add(id);
    current.value = null;
    pause.end(isPaused);
    worldPause?.end(id);
  }

  // Перерыв могли закончить без нас или вернуть его некому: пауза не должна остаться.
  const lostTimer = setTimeout(() => worldPause?.releaseLost(current.value?.id), RESTORE_TIMEOUT);

  const stop = withCleanups((onStop) => {
    onStop(() => worldPause?.stop());
    onStop(pause.stop);
    onStop(() => clearTimeout(lostTimer));
    onStop(api.socket.on('break:state', accept));
    onStop(api.socket.on('break:hello', greet));
    onStop(api.socket.on('break:answer', takeAnswer));
    onStop(
      api.socket.on('break:end', (payload) => {
        const ending = readEnding(payload);
        if (ending && ending.id === current.value?.id) end(ending.id, ending.isPaused);
      }),
    );
    // Вошли или перезагрузили страницу посреди перерыва.
    api.socket.emit('break:hello', hello);
  });

  return {
    current,
    isGM,
    userId: me.userId,
    open(): void {
      if (current.value) return;
      const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      current.value = { id, revision: 0, startedAt: Date.now(), endsAt: null, people: [] };
      send();
      worldPause?.start(id);
    },
    /** Свой ответ, а у мастера — ответ любого участника. */
    answer(status: Status, person = me): void {
      if (!current.value) return;
      if (isGM) {
        setPerson({ ...person, status });
        return;
      }
      const answer: Answer = { breakId: current.value.id, ...me, status };
      api.socket.emit('break:answer', answer, { to: 'gm' });
    },
    setCountdown: (minutes: number | null) =>
      change({ endsAt: minutes === null ? null : Date.now() + minutes * 60_000 }),
    close(): void {
      if (!current.value) return;
      const ending: Ending = {
        id: current.value.id,
        isPaused: worldPause?.isPausedByGm() ?? false,
      };
      api.socket.emit('break:end', ending);
      end(ending.id, ending.isPaused);
    },
    stop,
  };
}

export type BreakRoom = ReturnType<typeof createBreakRoom>;
