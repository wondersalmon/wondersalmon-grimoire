// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';

import { readyCheck } from '../src/ready-check';
import { type BreakRoom, createBreakRoom, RESTORE_TIMEOUT } from '../src/ready-check/breakRoom';
import BreakPanel from '../src/ready-check/BreakPanel.vue';
import { readState } from '../src/ready-check/protocol';
import { createWorldPause, LATE_TIMEOUT, PAUSE_TIMEOUT } from '../src/ready-check/worldPause';
import type { SettingValue, WorldEntity } from '../src/shared/vttg';
import { createApi } from './fakeApi';

type Client = ReturnType<typeof createApi> & { room: BreakRoom; userId: string };

/** Стол из нескольких клиентов: события ходят, как через сервер VTTG. */
function createTable() {
  const clients: Client[] = [];
  /** Настройки мира у всех одни. */
  const settings: Record<string, SettingValue> = {};

  function join(userId: string, isGM = false, actors: WorldEntity[] = []): Client {
    const fake = createApi(settings, { isGM });
    fake.api.settings.set = async (key, value) => {
      if (!isGM) throw new Error('Настройку мира меняет только мастер');
      settings[key] = value;
      [...clients].forEach(({ change }) => change(key, value));
    };
    fake.entities.push(...actors);
    const deliver: typeof fake.api.socket.emit = (eventName, payload, { to } = {}) => {
      const copy: unknown = structuredClone(payload);
      for (const other of clients) {
        const isAddressee = !to || (to === 'gm' ? other.room.isGM : to.includes(other.userId));
        if (other.userId !== userId && isAddressee) other.receive(eventName, copy);
      }
    };
    // Ответ на приветствие по сети приходит уже после запуска функции.
    const greetings: Array<Parameters<typeof deliver>> = [];
    fake.api.socket.emit = (...event) => void greetings.push(event);
    const room = createBreakRoom(fake.api, { userId, name: `Имя ${userId}` });
    const client = { ...fake, room, userId };
    clients.push(client);
    fake.api.socket.emit = deliver;
    greetings.forEach((event) => deliver(...event));
    return client;
  }

  function leave(client: Client): void {
    client.room.stop();
    clients.splice(clients.indexOf(client), 1);
  }

  return { join, leave, settings };
}

const statuses = ({ room }: Client) =>
  Object.fromEntries(room.current.value?.people.map((it) => [it.userId, it.status]) ?? []);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 24, 20, 0) });
  sessionStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Стор приложения с паузой игры. */
function stubWorld(isGamePaused = false) {
  const store = reactive({
    isGamePaused,
    setGamePaused: (isPaused: boolean) => void (store.isGamePaused = isPaused),
  });
  vi.stubGlobal('__VTTHost', { '@/stores/worldStore': { useWorldStore: () => store } });
  return store;
}

describe('перерыв', () => {
  it('собирает игроков и показывает ответы всем', async () => {
    const { join } = createTable();
    const [gm, bard, rogue] = [join('gm', true), join('bard'), join('rogue')];
    await gm.room.open();
    expect(statuses(gm)).toEqual({ bard: 'waiting', rogue: 'waiting' });

    bard.room.answer('back');
    rogue.room.answer('away');
    for (const client of [gm, bard, rogue]) {
      expect(statuses(client)).toEqual({ bard: 'back', rogue: 'away' });
    }

    gm.room.answer('back', { userId: 'rogue', name: 'Имя rogue' });
    expect(statuses(bard)).toEqual({ bard: 'back', rogue: 'back' });

    await gm.room.close();
    expect(bard.room.current.value).toBeNull();
  });

  it('«Закончить» сразу после «Объявить» не теряется', async () => {
    const { join } = createTable();
    const [gm, bard] = [join('gm', true), join('bard')];
    const { set } = gm.api.settings;
    gm.api.settings.set = async (key, value) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return set(key, value);
    };
    void gm.room.open();
    void gm.room.close();
    await vi.advanceTimersByTimeAsync(2000);
    expect([gm.room.current.value, bard.room.current.value]).toEqual([null, null]);
  });

  it('опоздавший игрок попадает в список', async () => {
    const { join } = createTable();
    const gm = join('gm', true);
    await gm.room.open();
    vi.advanceTimersByTime(60_000);
    const bard = join('bard');
    expect(statuses(bard)).toEqual({ bard: 'waiting' });
    expect(bard.room.current.value!.startedAt).toBe(gm.room.current.value!.startedAt);
  });

  it('перезагрузка не теряет перерыв ни у мастера, ни у игрока', async () => {
    const { join, leave } = createTable();
    const gm = join('gm', true);
    const bard = join('bard');
    await gm.room.open();
    gm.room.setCountdown(5);
    bard.room.answer('back');

    leave(gm);
    const sameGM = join('gm', true);
    expect(statuses(sameGM)).toEqual({ bard: 'back' });
    expect(sameGM.room.current.value!.endsAt).toBe(Date.now() + 5 * 60_000);

    leave(bard);
    expect(statuses(join('bard'))).toEqual({ bard: 'back' });
  });

  it('вернувшийся мастер отдаёт перерыв тем, кто перезагрузился без него', async () => {
    const { join, leave } = createTable();
    const gm = join('gm', true);
    const [bard, rogue] = [join('bard'), join('rogue')];
    await gm.room.open();
    leave(gm);
    leave(rogue);
    const sameRogue = join('rogue');
    expect(sameRogue.room.current.value).toBeNull();
    join('gm', true);
    expect(statuses(sameRogue)).toEqual({ bard: 'waiting', rogue: 'waiting' });
    expect(statuses(bard)).toEqual(statuses(sameRogue));
  });

  it('игрок не может подменить перерыв мастера', async () => {
    const { join } = createTable();
    const [gm, bard] = [join('gm', true), join('bard')];
    await gm.room.open();
    const { id } = gm.room.current.value!;
    const fake = { id: 'fake', revision: 1, elapsed: 0, people: [] };
    gm.receive('break:state', fake);
    gm.receive('break:state', { ...fake, id, revision: 900_000 });
    gm.receive('break:state', { ...fake, id, revision: Number.MAX_SAFE_INTEGER });
    gm.room.setCountdown(5);
    expect(bard.room.current.value).toMatchObject({ id, people: [{ userId: 'bard' }] });
    expect(bard.room.current.value!.endsAt).not.toBeNull();
  });

  it('отсчёт по сети не подделать', async () => {
    const { join } = createTable();
    const [gm, bard] = [join('gm', true), join('bard')];
    await gm.room.open();
    gm.room.setCountdown(5);
    await vi.advanceTimersByTimeAsync(0);
    const endsAt = Date.now() + 5 * 60_000;
    const { id, revision } = gm.room.current.value!;
    for (const { receive } of [gm, bard]) {
      receive('break:state', { id, revision: revision + 1, elapsed: 0, remaining: 1, people: [] });
    }
    bard.room.setCountdown(1);
    expect([gm, bard].map(({ room }) => room.current.value!.endsAt)).toEqual([endsAt, endsAt]);
    gm.room.setCountdown(null);
    await vi.advanceTimersByTimeAsync(0);
    expect([gm, bard].map(({ room }) => room.current.value!.endsAt)).toEqual([null, null]);
  });

  it('часы мастера спешат — у тех, кто в мире, отсчёт всё равно полный', async () => {
    const { join } = createTable();
    const [gm, bard] = [join('gm', true), join('bard')];
    await gm.room.open();
    const value = { breakId: gm.room.current.value!.id, endsAt: Date.now() + 900_000 };
    const raw = JSON.stringify({ ...value, remaining: 300_000 });
    bard.change('break-countdown', raw);
    const endsAt = Date.now() + 300_000;
    vi.advanceTimersByTime(60_000);
    bard.change('break-countdown', raw);
    expect(bard.room.current.value!.endsAt).toBe(endsAt);
  });

  it('два отсчёта подряд: остаётся последний, а после отказа — прежний', async () => {
    const { join } = createTable();
    const [gm, bard] = [join('gm', true), join('bard')];
    await gm.room.open();
    const { set } = gm.api.settings;
    gm.api.settings.set = async (key, value) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return set(key, value);
    };
    const endsAt = Date.now() + 10 * 60_000;
    const ends = () => gm.room.current.value!.endsAt;
    gm.room.setCountdown(5);
    gm.room.setCountdown(10);
    expect(ends()).toBe(endsAt);
    await vi.advanceTimersByTimeAsync(300);
    expect([ends(), bard.room.current.value!.endsAt]).toEqual([endsAt, endsAt + 300]);

    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    gm.api.settings.set = async () => {
      throw new Error('Нет связи');
    };
    gm.room.setCountdown(15);
    await vi.advanceTimersByTimeAsync(0);
    expect(ends()).toBe(endsAt);
    expect(gm.notices).toEqual(['Отсчёт не изменился: Нет связи']);
  });

  it.each([
    ['первая запись отклонена позже', [200, 100], [5, 10], 10],
    ['вторая запись отклонена раньше', [200, 100], [10, 5], 10],
  ])('%s: у мастера тот же отсчёт, что в мире', async (_, delays, minutes, kept) => {
    const { join, settings } = createTable();
    const gm = join('gm', true);
    await gm.room.open();
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    const { set } = gm.api.settings;
    const queue = [...delays];
    gm.api.settings.set = async (key, value) => {
      await new Promise((resolve) => setTimeout(resolve, queue.shift()));
      const { remaining } = JSON.parse(String(value)) as { remaining: number };
      if (remaining !== kept * 60_000) throw new Error('Нет связи');
      return set(key, value);
    };
    minutes.forEach((it) => gm.room.setCountdown(it));
    await vi.advanceTimersByTimeAsync(200);
    const saved = JSON.parse(String(settings['break-countdown'])) as { endsAt: number };
    expect(gm.room.current.value!.endsAt).toBe(saved.endsAt);
  });

  it('другой мастер изменил отсчёт, пока шла своя запись: действует то, что в мире', async () => {
    const { join, settings } = createTable();
    const gm = join('gm', true);
    await gm.room.open();
    const breakId = gm.room.current.value!.id;
    const foreign = { breakId, endsAt: Date.now() + 900_000, remaining: 900_000 };
    const { set } = gm.api.settings;
    gm.api.settings.set = async (key, value) => {
      await set(key, value);
      await set(key, JSON.stringify(foreign));
    };
    gm.room.setCountdown(5);
    await vi.advanceTimersByTimeAsync(0);
    expect(settings['break-countdown']).toBe(JSON.stringify(foreign));
    expect(gm.room.current.value!.endsAt).toBe(foreign.endsAt);
  });

  it('отсчёт прошлого перерыва в новый не переходит', async () => {
    const { join } = createTable();
    const [gm, bard] = [join('gm', true), join('bard')];
    await gm.room.open();
    gm.room.setCountdown(5);
    await gm.room.close();
    await gm.room.open();
    expect([gm, bard].map(({ room }) => room.current.value!.endsAt)).toEqual([null, null]);
  });

  it('лишние участники не ломают рассылку', async () => {
    const { join } = createTable();
    const [gm, bard] = [join('gm', true), join('bard')];
    await gm.room.open();
    for (let index = 0; index < 60; index += 1) {
      gm.receive('break:hello', { userId: `spam-${index}`, name: 'Спам', isGM: false });
    }
    bard.room.answer('back');
    expect(statuses(bard).bard).toBe('back');
  });

  it('старый перерыв не вытесняет новый', async () => {
    const { join } = createTable();
    const [gm, bard] = [join('gm', true), join('bard')];
    await gm.room.open();
    const { id } = gm.room.current.value!;
    const old = { id: 'old', revision: 9, elapsed: 60_000, people: [] };
    bard.receive('break:state', old);
    expect(bard.room.current.value!.id).toBe(id);
  });

  it('закрытый перерыв не возвращается с запоздалой копией', async () => {
    const { join } = createTable();
    const [gm, bard] = [join('gm', true), join('bard')];
    await gm.room.open();
    const { id } = gm.room.current.value!;
    await gm.room.close();
    const late = { id, revision: 50, elapsed: 0, people: [] };
    for (const { receive, room } of [gm, bard]) {
      receive('break:state', late);
      expect(room.current.value).toBeNull();
    }
  });

  it('перерыв «из будущего» не принимает', () => {
    const state = { id: 'x', revision: 1, elapsed: -60_000, people: [] };
    expect(readState(state)).toBeNull();
  });

  it('отметка без мастера видна сразу и доходит, когда он вернулся', async () => {
    const { join, leave } = createTable();
    const [gm, bard] = [join('gm', true), join('bard')];
    await gm.room.open();
    leave(gm);
    bard.room.answer('away');
    expect([bard.room.pending.value, statuses(bard)]).toEqual(['away', { bard: 'waiting' }]);
    const back = join('gm', true);
    expect(statuses(back)).toEqual({ bard: 'away' });
    expect([bard.room.pending.value, statuses(bard)]).toEqual([null, { bard: 'away' }]);
    back.room.answer('back', { userId: 'bard', name: 'Имя bard' });
    expect(statuses(bard)).toEqual({ bard: 'back' });
  });

  it('подтверждение прежней отметки не отменяет новую', async () => {
    const { join } = createTable();
    const [gm, bard] = [join('gm', true), join('bard')];
    await gm.room.open();
    const { emit } = bard.api.socket;
    const late: Array<Parameters<typeof emit>> = [];
    bard.api.socket.emit = (...event) => void late.push(event);
    bard.room.answer('away');
    bard.room.answer('back');
    bard.api.socket.emit = emit;
    emit(...late[0]!);
    expect([bard.room.pending.value, statuses(bard)]).toEqual(['back', { bard: 'away' }]);
    emit(...late[1]!);
    expect([bard.room.pending.value, statuses(bard)]).toEqual([null, { bard: 'back' }]);
  });

  it('потерянная отметка не откатывает правку мастера', async () => {
    const { join, leave } = createTable();
    const [gm, bard] = [join('gm', true), join('bard')];
    await gm.room.open();
    const { emit } = bard.api.socket;
    bard.api.socket.emit = () => {};
    bard.room.answer('away');
    bard.api.socket.emit = emit;
    gm.room.answer('back', { userId: 'bard', name: 'Имя bard' });
    expect(bard.room.pending.value).toBeNull();
    leave(gm);
    expect(statuses(join('gm', true))).toEqual({ bard: 'back' });
  });

  it('игрок не может ответить за другого', async () => {
    const { join } = createTable();
    const [gm, bard] = [join('gm', true), join('bard')];
    await gm.room.open();
    bard.room.answer('back', { userId: 'gm', name: 'Мастер' });
    expect(statuses(gm)).toEqual({ bard: 'back' });
  });

  it('игрок не может ни начать, ни закончить перерыв', async () => {
    const { join } = createTable();
    const [gm, bard, rogue] = [join('gm', true), join('bard'), join('rogue')];
    const fake = { id: 'fake', revision: 1, elapsed: 0, people: [] };
    for (const { receive, room } of [gm, rogue]) {
      receive('break:state', fake);
      expect(room.current.value).toBeNull();
    }
    await gm.room.open();
    const { id } = gm.room.current.value!;
    gm.receive('break:end', { id, isPaused: false });
    await bard.room.close();
    expect(gm.room.current.value?.id).toBe(id);
    expect(rogue.room.current.value?.id).toBe(id);
  });

  it('второй мастер заканчивает перерыв первого', async () => {
    const { join } = createTable();
    const [gm, second, bard] = [join('gm', true), join('second', true), join('bard')];
    await gm.room.open();
    await second.room.close();
    for (const { room } of [gm, second, bard]) expect(room.current.value).toBeNull();
  });

  it('два мастера начали разом — остаётся один перерыв', async () => {
    const { join, settings } = createTable();
    const [gm, second, bard] = [join('gm', true), join('second', true), join('bard')];
    // Запись первого ещё в пути, поэтому второй о ней не знает.
    const { set } = gm.api.settings;
    let deliver = () => {};
    gm.api.settings.set = (key, value) =>
      new Promise((resolve) => (deliver = () => resolve(set(key, value))));
    const opening = gm.room.open();
    await second.room.open();
    deliver();
    await opening;
    const { id } = JSON.parse(settings.break as string) as { id: string };
    for (const { room } of [gm, second, bard]) expect(room.current.value?.id).toBe(id);
  });

  it('сервер отказал — перерыв не начинается', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { join } = createTable();
    const [gm, bard] = [join('gm', true), join('bard')];
    gm.api.settings.set = async () => {
      throw new Error('Нет связи');
    };
    await gm.room.open();
    expect(gm.notices).toEqual([expect.stringContaining('Перерыв не начался')]);
    for (const { room } of [gm, bard]) expect(room.current.value).toBeNull();
    vi.restoreAllMocks();
  });

  it('брошенный перерыв после входа мастера считается законченным', async () => {
    const { join, leave } = createTable();
    const gm = join('gm', true);
    await gm.room.open();
    leave(gm);
    const again = join('gm', true);
    expect(again.room.current.value).toBeNull();
    await vi.advanceTimersByTimeAsync(RESTORE_TIMEOUT);
    expect(join('bard').room.current.value).toBeNull();
    await again.room.open();
    expect(again.room.current.value).not.toBeNull();
  });

  it('негодные данные отбрасывает', () => {
    const { join } = createTable();
    const bard = join('bard');
    bard.receive('break:state', { id: 'x', people: 'все' });
    bard.receive('break:state', null);
    expect(bard.room.current.value).toBeNull();
    const state = { id: 'x', revision: 1, elapsed: 0, people: [] };
    expect(readState(state)).toEqual(state);
    expect(
      readState({ ...state, people: [{ userId: 'a', name: 'А', status: 'спит' }] }),
    ).toBeNull();
  });
});

describe('пауза на перерыве', () => {
  /** Мастер и игрок, у каждого своя копия стора. */
  function pauseTable(isGamePaused = false) {
    const { join } = createTable();
    const gmStore = stubWorld(isGamePaused);
    const gm = join('gm', true);
    const store = stubWorld(isGamePaused);
    const bard = join('bard');
    /** Кнопка паузы VTTG: состояние с сервера приходит всем. */
    const press = (isPaused: boolean) =>
      [gmStore, store].forEach((it) => void (it.isGamePaused = isPaused));
    return { join, gm, bard, gmStore, store, press };
  }

  it('у игрока ставится с началом и снимается с концом, мастеру не мешает', async () => {
    const { gm, gmStore, store } = pauseTable();
    await gm.room.open();
    expect([gmStore.isGamePaused, store.isGamePaused]).toEqual([false, true]);
    await gm.room.close();
    expect([gmStore.isGamePaused, store.isGamePaused]).toEqual([false, false]);
  });

  it('ставится и тому, кто зашёл посреди перерыва', async () => {
    const { join, gm } = pauseTable();
    await gm.room.open();
    const store = stubWorld();
    join('late');
    expect(store.isGamePaused).toBe(true);
  });

  it('пауза, которая стояла до перерыва, остаётся', async () => {
    const { gm, store } = pauseTable(true);
    await gm.room.open();
    await gm.room.close();
    expect(store.isGamePaused).toBe(true);
  });

  it('пауза, которую мастер поставил во время перерыва, остаётся', async () => {
    const { gm, store, press } = pauseTable();
    await gm.room.open();
    press(true);
    await gm.room.close();
    expect(store.isGamePaused).toBe(true);
  });

  it('мастер поставил и снял паузу: игроки свободны до конца перерыва', async () => {
    const { gm, store, press } = pauseTable();
    await gm.room.open();
    press(true);
    press(false);
    expect(store.isGamePaused).toBe(false);
    await gm.room.close();
    expect(store.isGamePaused).toBe(false);
  });

  it('снимается, даже если стор узнаёт о ней позже', async () => {
    const { gm, store } = pauseTable();
    const sent: boolean[] = [];
    store.setGamePaused = (isPaused) => void sent.push(isPaused);
    await gm.room.open();
    await gm.room.close();
    expect(sent).toEqual([true, false]);
  });

  it('снимается, когда функцию выключили посреди перерыва', async () => {
    const { gm, bard, store } = pauseTable();
    await gm.room.open();
    bard.room.stop();
    expect(store.isGamePaused).toBe(false);
  });

  it('сбой паузы перерыву не мешает', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { gm, bard, store } = pauseTable();
    store.setGamePaused = () => {
      throw new Error('Нет прав');
    };
    await gm.room.open();
    expect(bard.room.current.value).not.toBeNull();
    vi.restoreAllMocks();
  });
});

describe('пауза всего мира', () => {
  /** Стол, где у мастера есть родная кнопка паузы: она меняет состояние у всех. */
  function worldTable(isGamePaused = false) {
    const table = createTable();
    const gmStore = stubWorld(isGamePaused);
    const gm = table.join('gm', true);
    const store = stubWorld(isGamePaused);
    table.join('bard');
    const button = document.createElement('button');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    button.append(path);
    const rail = document.createElement('div');
    rail.className = 'hud-rail';
    rail.append(button);
    document.body.append(rail);
    const draw = () =>
      path.setAttribute(
        'd',
        gmStore.isGamePaused ? 'M7 4v16l13-8z' : 'M6 6a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v12',
      );
    draw();
    button.addEventListener('click', () => {
      const next = !gmStore.isGamePaused;
      [gmStore, store].forEach((it) => void (it.isGamePaused = next));
      draw();
    });
    const paused = () => [gmStore.isGamePaused, store.isGamePaused];
    return { ...table, gm, gmStore, store, button, paused };
  }
  afterEach(() => void (document.body.innerHTML = ''));

  it('ставится и у мастера, а с концом перерыва снимается', async () => {
    const { gm, paused } = worldTable();
    await gm.room.open();
    expect(paused()).toEqual([true, true]);
    await gm.room.close();
    expect(paused()).toEqual([false, false]);
    vi.advanceTimersByTime(PAUSE_TIMEOUT);
    expect(gm.notices).toEqual([]);
  });

  it('паузу мастера не трогает: ни прежнюю, ни поставленную заново', async () => {
    const before = worldTable(true);
    await before.gm.room.open();
    await before.gm.room.close();
    expect(before.paused()).toEqual([true, true]);
    document.body.innerHTML = '';

    const { gm, button, paused } = worldTable();
    await gm.room.open();
    button.click();
    expect(paused()).toEqual([false, false]);
    button.click();
    await gm.room.close();
    expect(paused()).toEqual([true, true]);
  });

  it('снимается и после перезагрузки страницы мастера', async () => {
    const { gm, join, gmStore, paused } = worldTable();
    await gm.room.open();
    // Страницу закрыли, не дав функции убрать за собой.
    vi.stubGlobal('__VTTHost', { '@/stores/worldStore': { useWorldStore: () => gmStore } });
    const reloaded = join('gm-again', true);
    expect(reloaded.room.current.value).not.toBeNull();
    await reloaded.room.close();
    expect(paused()).toEqual([false, false]);
  });

  it('снимается, когда мастер выключил функцию', async () => {
    const { gm, paused } = worldTable();
    await gm.room.open();
    gm.room.stop();
    expect(paused()[0]).toBe(false);
  });

  it('без кнопки остаётся пауза у игроков, а мастер об этом знает', async () => {
    const { gm, button, paused } = worldTable();
    button.remove();
    await gm.room.open();
    expect(paused()).toEqual([false, true]);
    expect(gm.notices).toEqual([expect.stringContaining('Мир не встал на паузу')]);
    await gm.room.close();
    expect(paused()).toEqual([false, false]);
  });

  it('предупреждает, если кнопка не сработала', async () => {
    const { gm, button } = worldTable();
    button.replaceWith(button.cloneNode(true));
    await gm.room.open();
    expect(gm.notices).toEqual([]);
    vi.advanceTimersByTime(PAUSE_TIMEOUT);
    expect(gm.notices).toEqual([expect.stringContaining('Мир не встал на паузу')]);
  });
});

describe('пауза мира, когда сервер отвечает не сразу', () => {
  const LAG = 100;

  function setup(lag = LAG) {
    const store = stubWorld(false);
    document.body.innerHTML =
      '<div class="hud-rail"><button><svg><path d="M6 6a1 1 0 0 1 1-1h2"/></svg></button></div>';
    const button = document.querySelector('button')!;
    let onServer = false;
    let clicks = 0;
    button.addEventListener('click', () => {
      clicks += 1;
      onServer = !onServer;
      const value = onServer;
      setTimeout(() => {
        store.isGamePaused = value;
        const icon = value ? 'M7 4v16l13-8z' : 'M6 6a1 1 0 0 1 1-1h2';
        document.querySelector('path')!.setAttribute('d', icon);
      }, lag);
    });
    const { api, notices } = createApi();
    const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
    return {
      api,
      notices,
      store,
      button,
      pass,
      clicks: () => clicks,
      pause: createWorldPause(api),
    };
  }
  afterEach(() => void (document.body.innerHTML = ''));

  it('перерыв закончили раньше ответа — мир не остаётся на паузе', async () => {
    const { pause, pass, store, notices } = setup();
    pause.start('a');
    pause.end('a');
    await pass(PAUSE_TIMEOUT * 3);
    expect([store.isGamePaused, notices]).toEqual([false, []]);
  });

  it('функцию выключили раньше ответа — пауза снята, слежки не осталось', async () => {
    const { pause, pass, store, notices, clicks } = setup();
    pause.start('a');
    pause.stop();
    await pass(PAUSE_TIMEOUT * 3);
    expect([store.isGamePaused, notices, clicks()]).toEqual([false, [], 2]);
    sessionStorage.setItem('wondersalmon-grimoire:paused-by', 'other');
    store.isGamePaused = true;
    store.isGamePaused = false;
    expect(sessionStorage.getItem('wondersalmon-grimoire:paused-by')).toBe('other');
  });

  it('закончили и сразу начали снова — перерыв идёт с паузой', async () => {
    const { pause, pass, store, clicks } = setup();
    pause.start('a');
    pause.end('a');
    pause.start('b');
    await pass(PAUSE_TIMEOUT * 3);
    expect([store.isGamePaused, clicks()]).toEqual([true, 1]);
    // Теперь новый перерыв начали, пока снимается пауза прежнего.
    pause.end('b');
    pause.start('c');
    await pass(PAUSE_TIMEOUT * 3);
    expect(store.isGamePaused).toBe(true);
    pause.end('c');
    await pass(PAUSE_TIMEOUT * 3);
    expect(store.isGamePaused).toBe(false);
  });

  it('ответ опоздал — пауза всё равно снимается', async () => {
    const slow = setup(PAUSE_TIMEOUT + 500);
    slow.pause.start('a');
    slow.pause.end('a');
    await slow.pass(LATE_TIMEOUT);
    expect([slow.store.isGamePaused, slow.clicks()]).toEqual([false, 2]);

    slow.pause.start('b');
    await slow.pass(PAUSE_TIMEOUT + 1000);
    expect(slow.notices.at(-1)).toContain('Мир не встал на паузу');
    expect([slow.store.isGamePaused, slow.pause.isPausedByGm()]).toEqual([true, false]);
    slow.pause.end('b');
    await slow.pass(LATE_TIMEOUT);
    expect(slow.store.isGamePaused).toBe(false);
  });

  it('ответа не было совсем — следующая пауза мастера не наша', async () => {
    const { pause, pass, store, button } = setup();
    button.replaceWith(button.cloneNode(true));
    pause.start('a');
    pause.stop();
    await pass(LATE_TIMEOUT);
    store.isGamePaused = true;
    await pass(LATE_TIMEOUT);
    expect(store.isGamePaused).toBe(true);
  });

  it('паузу потерянного перерыва снимает следующий или ожидание после загрузки', async () => {
    const { api, pause, pass, store } = setup();
    pause.start('a');
    await pass(LAG);
    const reloaded = createWorldPause(api);
    reloaded.releaseLost('a');
    await pass(PAUSE_TIMEOUT);
    expect(store.isGamePaused).toBe(true);
    reloaded.start('b');
    reloaded.end('b');
    await pass(PAUSE_TIMEOUT);
    expect(store.isGamePaused).toBe(false);

    reloaded.start('c');
    await pass(LAG);
    createWorldPause(api).releaseLost(undefined);
    await pass(PAUSE_TIMEOUT);
    expect(store.isGamePaused).toBe(false);
  });
});

describe('объявление перерыва', () => {
  it('начало и конец видны и слышны', async () => {
    const { api, slots, sounds } = createApi();
    const stop = readyCheck.start(api);
    const overlay = mount(slots.get('scene:overlay')!);
    const button = mount(slots.get('toolbar:buttons')!).get('button');
    const caption = () => document.querySelector('.qol-title')?.textContent.trim();

    await button.trigger('click');
    expect(caption()).toBe('Перерыв');
    await button.trigger('click');
    expect(caption()).toBe('Перерыв окончен');
    expect(sounds).toHaveLength(2);
    expect(sounds[0]).toMatch(/^data:audio\/wav;base64,UklGR/);
    expect(sounds[0]).not.toBe(sounds[1]);
    overlay.unmount();
    stop();
  });

  it('конец отсчёта звенит один раз, даже если часы у игрока поправились', async () => {
    const settings = { break: JSON.stringify({ id: 'x' }) };
    const { api, sounds, receive, change } = createApi(settings, { isGM: false });
    const stop = readyCheck.start(api);
    receive('break:state', { id: 'x', people: [], elapsed: 60_000, revision: 1 });
    const count = (remaining: number) => {
      const endsAt = Date.now() + remaining;
      change('break-countdown', JSON.stringify({ breakId: 'x', endsAt, remaining }));
    };
    count(300_000);
    await vi.advanceTimersByTimeAsync(299_000);
    expect(sounds).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    count(200);
    await vi.advanceTimersByTimeAsync(1000);
    expect(sounds).toHaveLength(1);
    count(300_000);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(sounds).toHaveLength(2);
    stop();
  });

  it('мастер узнаёт, что все на месте', async () => {
    const { api, slots, notices, receive } = createApi();
    const stop = readyCheck.start(api);
    await mount(slots.get('toolbar:buttons')!).get('button').trigger('click');
    const { id } = JSON.parse(String(api.settings.get('break'))) as { id: string };
    const person = { userId: 'bard', name: 'Бард' };
    receive('break:hello', { ...person, isGM: false });
    await nextTick();
    expect(notices).toEqual([]);
    receive('break:answer', { breakId: id, ...person, status: 'back' });
    await nextTick();
    expect(notices).toEqual(['Все на месте: Можно продолжать игру']);
    stop();
  });

  it('тому, кто зашёл посреди перерыва, о начале не объявляет', async () => {
    const settings = { break: JSON.stringify({ id: 'x' }) };
    const { api, sounds, receive, slots } = createApi(settings, { isGM: false });
    const stop = readyCheck.start(api);
    const state = { id: 'x', revision: 1, people: [] };
    receive('break:state', { ...state, elapsed: 60_000 });
    const overlay = mount(slots.get('scene:overlay')!);
    expect(document.querySelector('.qol-break')).not.toBeNull();
    overlay.unmount();
    expect(sounds).toEqual([]);
    stop();
  });
});

describe('панель перерыва', () => {
  it('показывает портрет, который прислал мастер, а без него — первую букву', async () => {
    const { join } = createTable();
    const hero = { id: 'hero', name: 'Лира', entityType: 'actor' as const, ownerIds: ['bard'] };
    const gm = join('gm', true, [{ ...hero, avatar: 'assets/lyra.png' }]);
    const [bard] = [join('bard'), join('rogue')];
    await gm.room.open();
    const panel = mountPanel(bard.room);
    expect(panel.get('img').attributes('src')).toBe('/assets/lyra.png');
    expect(panel.get('span.qol-break__portrait').text()).toBe('И');
    await panel.get('img').trigger('error');
    expect(panel.find('img').exists()).toBe(false);
    panel.unmount();
  });

  it('чужой адрес картинки по сети не принимает', () => {
    const person = { userId: 'a', name: 'А', status: 'away' };
    const read = (avatar: string) =>
      readState({
        id: 'x',
        revision: 1,
        elapsed: 0,

        people: [{ ...person, avatar }],
      })!.people[0]!.avatar;
    for (const path of ['/assets/a.png', 'assets/a.png', 'портреты/Лира 1.png']) {
      expect(read(path)).toBe(path);
    }
    const foreign = [
      'https://evil.example/a.png',
      '//evil.example/a.png',
      '/\\evil.example/a.png',
      // Свой адрес, но не картинка: действие стола по ссылке.
      '/api/worlds/stop',
      '/api/worlds/stop?x=a.png',
      '/api/stop#a.png',
    ];
    // Табуляцию и перевод строки браузер из адреса выбрасывает.
    const sly = [
      '/\t/evil.example/a.png',
      '\t//evil.example/a.png',
      '\t/evil.example/a.png',
      '/\n/evil.example/a.png',
      '/\r/evil.example/a.png',
    ];
    for (const url of [...foreign, ...sly, 'data:image/png,a', '']) {
      expect(read(url), JSON.stringify(url)).toBeUndefined();
    }
  });

  const mountPanel = (room: BreakRoom, findPortrait = (): string | undefined => undefined) =>
    mount(BreakPanel, { props: { room, findPortrait }, global: { stubs: { teleport: true } } });

  it('игрок отвечает кнопками', async () => {
    const { join } = createTable();
    const [gm, bard] = [join('gm', true), join('bard')];
    const panel = mountPanel(bard.room);
    expect(panel.find('.qol-break').exists()).toBe(false);

    await gm.room.open();
    await nextTick();
    await panel.findAll('footer button')[1]!.trigger('click');
    expect(panel.text()).toContain('на месте');
    expect(panel.text()).toContain('Все на месте!');
    panel.unmount();
  });

  it('мастер видит отсчёт и меняет ответ за игрока', async () => {
    const { join } = createTable();
    const [gm] = [join('gm', true), join('bard')];
    await gm.room.open();
    const panel = mountPanel(gm.room);
    const idle = vi.getTimerCount();
    await panel.findAll('footer button')[0]!.trigger('click');
    expect(vi.getTimerCount()).toBe(idle + 1);
    vi.advanceTimersByTime(1000);
    await nextTick();
    expect(panel.get('[role="timer"]').text()).toBe('4:59');
    const pressed = () => panel.findAll('footer [aria-pressed="true"]').map((it) => it.text());
    expect(pressed()).toEqual(['5']);
    gm.room.setCountdown(10);
    await nextTick();
    expect(pressed()).toEqual([]);
    vi.advanceTimersByTime(10 * 60_000);
    await nextTick();
    expect(panel.get('[role="timer"]').text()).toBe('время вышло');
    expect(vi.getTimerCount()).toBe(0);

    await panel.get('.qol-break__person').trigger('click');
    expect(statuses(gm)).toEqual({ bard: 'back' });
    panel.unmount();
  });
});
