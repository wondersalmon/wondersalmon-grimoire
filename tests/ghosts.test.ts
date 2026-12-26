// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ghosts } from '../src/ghosts';
import type { Encounter } from '../src/shared/vttg';
import { createApi, USER_ID } from './fakeApi';

const RAT = 'token-rat';
const GONE = 'ghosts:gone';
/** Дольше, чем нужно, чтобы запомнить место или поставить призрака. */
const A_MOMENT = 500;

const fight = (round: number, id = 'fight'): Encounter => ({
  id,
  entries: [],
  round,
  currentTurnIndex: -1,
  isActive: true,
});

let stop = () => {};
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  stop();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function setup({ isGM = false, ownerIds = [] as string[] } = {}) {
  const fake = createApi({}, { isGM, moduleId: 'wondersalmon-grimoire' });
  fake.entities.push({ id: 'rat', ownerIds });
  stop = ghosts.start(fake.api);
  const put = (x = 100) =>
    fake.addToken({ sceneId: 'scene', tokenId: RAT }, { x, y: 100, actorId: 'rat' });
  const walk = (x: number) => fake.moveToken(RAT, { x, y: 100 });
  const wait = (ms = A_MOMENT) => vi.advanceTimersByTime(ms);
  return { ...fake, put, walk, wait };
}

function setupPlayer(options = {}) {
  const fake = setup(options);
  const layer = fake.openFloor('ghosts');
  const graphics = layer.visible()[0]!;
  const poly = vi.spyOn(graphics, 'poly');
  const clear = vi.spyOn(graphics, 'clear');
  /** Левый край призраков, которые нарисованы сейчас. */
  const shown = () => {
    const since = clear.mock.invocationCallOrder.at(-1) ?? 0;
    return poly.mock.calls
      .filter((_, index) => poly.mock.invocationCallOrder[index]! > since)
      .map(([points]) => Math.round(Math.min(...points.filter((_, i) => i % 2 === 0)) - 10));
  };
  return { ...fake, shown };
}

describe('призрак у игрока', () => {
  it('остаётся там, где врага видели, и пропадает, когда враг снова на виду', () => {
    const { put, wait, removeToken, shown } = setupPlayer();
    put();
    wait();
    expect(shown()).toEqual([]);
    removeToken(RAT);
    wait();
    expect(shown()).toEqual([100]);
    put(300);
    wait(100);
    expect(shown()).toEqual([]);
  });

  it('не выдаёт, куда враг ушёл в темноте', () => {
    const { put, walk, wait, conceal, shown } = setupPlayer();
    put();
    wait();
    // VTTG доводит токен до конца пути и только потом прячет.
    for (const x of [150, 200, 250, 300]) {
      walk(x);
      wait(100);
    }
    conceal(RAT);
    wait();
    expect(shown()).toEqual([100]);
    walk(900);
    wait();
    expect(shown()).toEqual([100]);
  });

  it('запоминает новое место, если враг на нём постоял', () => {
    const { put, walk, wait, conceal, shown } = setupPlayer();
    put();
    wait();
    walk(300);
    wait();
    conceal(RAT);
    wait();
    expect(shown()).toEqual([300]);
  });

  it('не показывает прежнее место врага, который мелькнул в другом', () => {
    const { put, walk, wait, conceal, reveal, shown } = setupPlayer();
    put();
    wait();
    conceal(RAT);
    wait();
    walk(700);
    reveal(RAT);
    wait(200);
    conceal(RAT);
    wait();
    expect(shown()).toEqual([]);
  });

  it('не ставится, если токен пропал на мгновение', () => {
    const { put, wait, conceal, reveal, shown } = setupPlayer();
    put();
    wait();
    conceal(RAT);
    wait(200);
    reveal(RAT);
    wait();
    expect(shown()).toEqual([]);
  });

  it('не ставится дружественным существам', () => {
    const { put, entities, wait, removeToken, shown } = setupPlayer();
    entities[0]!.token = { disposition: 'friendly' };
    put();
    wait();
    removeToken(RAT);
    wait();
    expect(shown()).toEqual([]);
  });

  it.each([
    ['стал союзником', { token: { disposition: 'friendly' as const } }],
    ['перешёл к игроку', { ownerIds: [USER_ID] }],
  ])('не встаёт на видимый токен, если враг %s', (_, change) => {
    const { put, entities, wait, shown } = setupPlayer();
    put();
    wait();
    Object.assign(entities[0]!, change);
    wait();
    expect(shown()).toEqual([]);
  });

  it('исчезает, если враг вернулся союзником', () => {
    const { put, entities, wait, conceal, reveal, shown } = setupPlayer();
    put();
    wait();
    conceal(RAT);
    wait();
    expect(shown()).toEqual([100]);
    entities[0]!.token = { disposition: 'friendly' };
    reveal(RAT);
    wait(100);
    expect(shown()).toEqual([]);
  });

  it('смотрит на отношение самого токена, а потом уже существа', () => {
    const { addToken, entities, wait, removeToken, shown } = setupPlayer();
    entities[0]!.token = { disposition: 'friendly' };
    addToken(
      { sceneId: 'scene', tokenId: RAT },
      { x: 100, y: 100, actorId: 'rat', disposition: 'hostile' },
    );
    wait();
    removeToken(RAT);
    wait();
    expect(shown()).toEqual([100]);
  });

  it('не появляется, пока данные существа не пришли, но в срок гаснет и без них', () => {
    const { put, entities, wait, conceal, reveal, shown } = setupPlayer();
    put();
    wait();
    const [rat] = entities.splice(0);
    wait();
    expect(shown()).toEqual([]);
    entities.push(rat!);
    wait();
    conceal(RAT);
    wait();
    expect(shown()).toEqual([100]);
    entities.splice(0);
    reveal(RAT);
    wait(60_000);
    expect(shown()).toEqual([]);
  });

  it('не ставится персонажам игроков', () => {
    const { put, wait, removeToken, shown } = setupPlayer({ ownerIds: [USER_ID] });
    put();
    wait();
    removeToken(RAT);
    wait();
    expect(shown()).toEqual([]);
  });

  it('пропадает, когда мастер скрыл или удалил токен', () => {
    const { put, wait, removeToken, receive, shown } = setupPlayer();
    put();
    wait();
    removeToken(RAT);
    wait();
    receive(GONE, null);
    receive(GONE, { tokenId: 5 });
    expect(shown()).toEqual([100]);
    receive(GONE, { tokenId: RAT });
    expect(shown()).toEqual([]);
  });

  it('не мелькает, если сообщение мастера пришло сразу за пропажей или перед ней', () => {
    const { put, wait, removeToken, receive, shown } = setupPlayer();
    put();
    wait();
    removeToken(RAT);
    wait(100);
    receive(GONE, { tokenId: RAT });
    wait();
    expect(shown()).toEqual([]);
    put();
    wait();
    receive(GONE, { tokenId: RAT });
    wait(100);
    removeToken(RAT);
    wait();
    expect(shown()).toEqual([]);
  });

  it('вне боя гаснет через минуту', () => {
    const { put, wait, removeToken, shown } = setupPlayer();
    put();
    wait();
    removeToken(RAT);
    wait(59_000);
    expect(shown()).toEqual([100]);
    wait(2_000);
    expect(shown()).toEqual([]);
  });

  it('в бою гаснет через два раунда', () => {
    const { put, wait, removeToken, setEncounter, shown } = setupPlayer();
    setEncounter(fight(1));
    put();
    wait();
    removeToken(RAT);
    wait(120_000);
    setEncounter(fight(2));
    wait();
    expect(shown()).toEqual([100]);
    setEncounter(fight(3));
    wait();
    expect(shown()).toEqual([]);
  });

  it('пропадает с концом боя', () => {
    const { put, wait, removeToken, setEncounter, emit, shown } = setupPlayer();
    setEncounter(fight(1));
    put();
    wait();
    removeToken(RAT);
    wait();
    emit('combat:ended', 'fight');
    expect(shown()).toEqual([]);
  });

  it('виден только на своём этаже', () => {
    const { put, wait, removeToken, viewFloor, shown } = setupPlayer();
    put();
    wait();
    removeToken(RAT);
    wait();
    viewFloor('attic');
    expect(shown()).toEqual([]);
    viewFloor('base');
    expect(shown()).toEqual([100]);
  });

  it('не переживает смену сцены', () => {
    const { put, wait, removeToken, openScene, shown } = setupPlayer();
    put();
    wait();
    removeToken(RAT);
    wait();
    openScene('other');
    wait();
    openScene('scene');
    wait();
    expect(shown()).toEqual([]);
  });

  it('не судит по скрытой вкладке: там кадры не идут', () => {
    const { put, walk, wait, conceal, shown } = setupPlayer();
    put();
    wait();
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    walk(900);
    wait();
    conceal(RAT);
    hidden.mockReturnValue(false);
    wait();
    expect(shown()).toEqual([100]);
  });

  it('после выключения убирает за собой', () => {
    const { decorations, layers, hooks } = setupPlayer();
    stop();
    expect([decorations.size, layers.size, hooks.size, vi.getTimerCount()]).toEqual([0, 0, 0, 0]);
  });
});

describe('призраки у мастера', () => {
  it('не рисуются, но игроки узнают о скрытом и удалённом токене', () => {
    const { put, layers, moveToken, emit, calls } = setup({ isGM: true });
    put();
    expect(layers.size).toBe(0);
    moveToken(RAT, { x: 200, y: 100 });
    expect(calls).toEqual([]);

    const message = ['socket.emit', GONE, { tokenId: RAT }];
    moveToken(RAT, { x: 200, y: 100, hidden: true });
    moveToken(RAT, { x: 300, y: 100, hidden: true });
    expect(calls).toEqual([message]);
    moveToken(RAT, { x: 300, y: 100, hidden: false });
    expect(calls).toHaveLength(1);
    emit('token:deleted', 'scene', RAT);
    expect(calls).toEqual([message, message]);
  });

  it('об удалении скрытого токена игрокам не сообщают', () => {
    const { addToken, emit, calls } = setup({ isGM: true });
    addToken({ sceneId: 'scene', tokenId: RAT }, { x: 100, y: 100, hidden: true });
    emit('token:deleted', 'scene', RAT);
    expect(calls).toEqual([]);
  });
});
