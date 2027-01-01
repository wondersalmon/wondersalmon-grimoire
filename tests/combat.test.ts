// @vitest-environment happy-dom
import { type DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { addSelected } from '../src/add-selected';
import { CONFIRM_TIME, DOUBLE_CLICK, removeDefeated } from '../src/remove-defeated';
import { joinCombat } from '../src/squad/combat';
import { turnOrigin } from '../src/turn-origin';
import {
  describePath,
  readSpeed,
  TOO_FAR,
  tracePath,
  WITH_DASH,
  WITHIN_SPEED,
} from '../src/turn-origin/path';
import { turnRing } from '../src/turn-ring';
import { findNextEntry } from '../src/shared/turnOrder';
import type { CombatEntry, Encounter } from '../src/shared/vttg';
import { createApi, USER_ID } from './fakeApi';

const entry = (actorId: string, total: number, more: Partial<CombatEntry> = {}): CombatEntry => ({
  actorId,
  actorName: actorId,
  total,
  ownerIds: [],
  ...more,
});

const hero = entry('hero', 10, { ownerIds: [USER_ID] });
const ogre = entry('ogre', 20);
const rat = entry('rat', 15);

const encounter = (currentTurnIndex: number, more: Partial<Encounter> = {}): Encounter => ({
  id: 'fight',
  entries: [hero, ogre, rat],
  round: 1,
  currentTurnIndex,
  isActive: true,
  ...more,
});

const health = (id: string, current: number) => ({
  tokenId: `token-${id}`,
  entity: { id },
  resources: [{ key: 'hp', label: 'Хиты', current, max: 10, health: true }],
});

const place = (id: string, x = 0) =>
  [
    { sceneId: 'scene', tokenId: `token-${id}` },
    { x, y: 0, actorId: id },
  ] as const;

let stop = () => {};
afterEach(() => stop());

describe('следующий в очереди', () => {
  const nobody = () => false;

  it('идёт по инициативе и по кругу', () => {
    expect(findNextEntry(encounter(0), 'ogre', nobody)?.actorId).toBe('rat');
    expect(findNextEntry(encounter(1), 'rat', nobody)?.actorId).toBe('hero');
    expect(findNextEntry(encounter(2), 'hero', nobody)?.actorId).toBe('ogre');
  });

  it('пропускает выбывших', () => {
    expect(findNextEntry(encounter(0), 'ogre', (id) => id === 'rat')?.actorId).toBe('hero');
    const monsters = [ogre, rat];
    expect(findNextEntry(encounter(0, { entries: monsters }), 'ogre', () => true)).toBeNull();
  });

  it('не пропускает персонажа игрока без здоровья', () => {
    expect(findNextEntry(encounter(1), 'rat', () => true)?.actorId).toBe('hero');
  });

  it('не гадает, если порядок не по инициативе', () => {
    expect(findNextEntry(encounter(0), 'hero', nobody)).toBeNull();
  });
});

describe('твой ход', () => {
  function setup() {
    // Сплошное кольцо — один контур, его проще считать.
    const fake = createApi({ 'turn-ring-shape': 'solid' }, { isGM: false });
    stop = turnRing.start(fake.api);
    const drawn = Object.fromEntries(
      ['hero', 'ogre', 'rat'].map((id) => [id, fake.addToken(...place(id)).drawn[0]!]),
    );
    const alphaOf = (id: string) => (drawn[id]!.strokes > 0 ? drawn[id]!.strokeAlpha : 0);
    const ringed = () => Object.keys(drawn).filter((id) => alphaOf(id) > 0.5);
    const next = () => Object.keys(drawn).filter((id) => alphaOf(id) > 0 && alphaOf(id) <= 0.5);
    return { ...fake, ringed, next };
  }

  it('яркое кольцо у того, кто ходит, полупрозрачное — у следующего', () => {
    const { setEncounter, ringed, next } = setup();
    expect(ringed()).toEqual([]);
    setEncounter(encounter(0));
    expect([ringed(), next()]).toEqual([['ogre'], ['rat']]);
    setEncounter(encounter(2));
    expect([ringed(), next()]).toEqual([['hero'], ['ogre']]);
    setEncounter(encounter(2, { isActive: false }));
    expect([ringed(), next()]).toEqual([[], []]);
  });

  it('меняет вид кольца сразу, прозрачность следующего остаётся', async () => {
    const { addToken, change, setEncounter, ringed, next } = setup();
    const { drawn } = addToken(...place('ogre'));
    setEncounter(encounter(0));
    expect(drawn[0]!.strokeLook).toEqual({ color: '#60a5fa', width: 5 });

    change('turn-ring-color', 'coral');
    change('turn-ring-width', 'thick');
    await nextTick();
    expect(drawn[0]!.strokeLook).toEqual({ color: '#ff8a70', width: 8 });
    for (const [shape, strokes] of [
      ['double', 2],
      ['glow', 3],
      ['square', 1],
    ] as const) {
      change('turn-ring-shape', shape);
      await nextTick();
      expect(drawn[0]!.strokes).toBe(strokes);
      expect([ringed(), next()]).toEqual([['ogre'], ['rat']]);
    }
  });

  it('следующего не показывает, если порядок не по инициативе', () => {
    const { api, setEncounter, ringed, next } = setup();
    api.combat.getCurrentTurn = () => ({ encounterId: 'fight', actorId: 'hero', round: 1 });
    setEncounter(encounter(0));
    expect([ringed(), next()]).toEqual([['hero'], []]);
  });

  it('перескакивает через того, кто выбыл посреди чужого хода', async () => {
    const { setEncounter, displays, next } = setup();
    setEncounter(encounter(0));
    mount([...displays.values()][0]!, { props: health('rat', 0) as object });
    await nextTick();
    expect(next()).toEqual(['hero']);
  });

  it('работает и после смены сцены, которая уничтожила прежние кольца', () => {
    const { addToken, setEncounter, notices } = setup();
    addToken(...place('old')).drawn[0]!.destroy();
    const { drawn } = addToken(...place('hero'));
    setEncounter(encounter(1));
    expect(drawn[0]!.strokes).toBe(1);
    expect(notices).toEqual(['Вы ходите следующим: hero']);
  });

  it('предупреждает владельца один раз, даже если мастер откатил ход', () => {
    const { setEncounter, notices } = setup();
    setEncounter(encounter(0));
    expect(notices).toEqual([]);
    setEncounter(encounter(1));
    expect(notices).toEqual(['Вы ходите следующим: hero']);
    setEncounter(encounter(0));
    setEncounter(encounter(1));
    expect(notices).toHaveLength(1);
    setEncounter(encounter(1, { round: 2 }));
    expect(notices).toHaveLength(2);
  });

  it('у участника с двумя ходами подряд различает каждый', () => {
    const { emit, setEncounter, notices } = setup();
    const entries = [rat, { ...rat, entryId: 'extra' }, { ...hero, total: 1 }];
    setEncounter(encounter(0, { entries }));
    expect(notices).toEqual([]);
    // Событие о втором ходе не отличить от первого, пока не пришло состояние боя.
    emit('combat:turn-started', { encounterId: 'fight', actorId: 'rat', round: 1 });
    expect(notices).toEqual([]);
    setEncounter(encounter(1, { entries }));
    expect(notices).toEqual(['Вы ходите следующим: hero']);
  });

  it('не теряет уведомление, когда из очереди убрали выбывшего', () => {
    const { setEncounter, notices } = setup();
    const entries = [entry('dead', 30), ogre, rat, hero];
    setEncounter(encounter(0, { entries }));
    setEncounter(encounter(1, { entries }));
    setEncounter(encounter(0));
    setEncounter(encounter(1));
    expect(notices).toEqual(['Вы ходите следующим: hero']);
  });

  it('работает, если ход пришёл раньше состояния боя', () => {
    const { emit, setEncounter, notices } = setup();
    emit('combat:turn-started', { encounterId: 'fight', actorId: 'rat', round: 1 });
    expect(notices).toEqual([]);
    setEncounter(encounter(1));
    expect(notices).toHaveLength(1);
  });

  it('не раскрывает скрытое имя', () => {
    const { setEncounter, notices } = setup();
    const entries = [{ ...hero, nameHidden: true }, ogre, rat];
    setEncounter(encounter(1, { entries }));
    expect(notices).toEqual(['Вы ходите следующим']);
  });

  it('молчит при входе посреди боя', () => {
    const { api, emit, notices } = setup();
    api.combat.getEncounter = () => encounter(1);
    api.combat.getCurrentTurn = () => ({ encounterId: 'fight', actorId: 'rat', round: 1 });
    emit('combat:updated', encounter(1));
    expect(notices).toEqual([]);
  });
});

describe('путь за ход', () => {
  function setup(isGM = true) {
    const fake = createApi({}, { isGM });
    stop = turnOrigin.start(fake.api);
    for (const id of ['hero', 'ogre', 'rat']) fake.addToken(...place(id));
    const layer = fake.openFloor('turn-origin');
    const walk = (id: string, x: number) => fake.moveToken(`token-${id}`, { x, y: 0 });
    return { ...fake, walk, isShown: () => layer.visible()[0]!.strokes > 0 };
  }

  it('виден, пока токен не на месте, и пропадает со следующим ходом', () => {
    const { setEncounter, walk, isShown } = setup();
    setEncounter(encounter(0));
    expect(isShown()).toBe(false);
    walk('ogre', 100);
    expect(isShown()).toBe(true);
    walk('ogre', 0);
    expect(isShown()).toBe(false);
    walk('ogre', 100);
    setEncounter(encounter(1));
    expect(isShown()).toBe(false);
  });

  it.each([50, 100])('не стирает путь из-за соседей на сцене с %i токенами', (size) => {
    const fake = createApi();
    stop = turnOrigin.start(fake.api);
    fake.addToken(...place('ogre'));
    for (let i = 1; i < size; i++) fake.addToken(...place(`other-${i}`));
    const { visible } = fake.openFloor('turn-origin');
    fake.setEncounter(encounter(0));
    fake.api.tokens.move('scene', 'token-ogre', { x: 125, y: 25 });
    const outline = visible()[0]!;
    const clear = vi.spyOn(outline, 'clear');
    for (let i = 1; i < size; i++) {
      const id = `token-other-${i}`;
      fake.api.tokens.move('scene', id, { x: 125, y: 25 });
      fake.emit('token:floor-changed', 'scene', id, 'attic');
      fake.removeToken(id);
      fake.emit('token:deleted', 'scene', id);
    }
    expect(outline.strokes).toBeGreaterThan(0);
    expect(clear).toHaveBeenCalledTimes(0);

    fake.removeToken('token-ogre');
    fake.emit('token:deleted', 'scene', 'token-ogre');
    expect(outline.strokes).toBe(0);
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it('убирает контур при возврате, даже если сцена ещё хранит старые координаты', () => {
    vi.useFakeTimers();
    try {
      const fake = createApi({}, { hasLag: true });
      stop = turnOrigin.start(fake.api);
      fake.addToken(...place('ogre'));
      const { visible } = fake.openFloor('turn-origin');
      fake.setEncounter(encounter(0));
      fake.api.tokens.move('scene', 'token-ogre', { x: 125, y: 25 });
      vi.runOnlyPendingTimers();
      expect(visible()[0]!.strokes).toBeGreaterThan(0);
      fake.api.tokens.move('scene', 'token-ogre', { x: 25, y: 25 });
      vi.runOnlyPendingTimers();
      expect(visible()[0]!.strokes).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('возвращает путь, когда ходящий токен снова появляется на сцене', () => {
    const fake = createApi();
    stop = turnOrigin.start(fake.api);
    fake.addToken(...place('ogre'));
    const { visible } = fake.openFloor('turn-origin');
    fake.setEncounter(encounter(0));
    fake.api.tokens.move('scene', 'token-ogre', { x: 125, y: 25 });
    const outline = visible()[0]!;
    // Линия и тёмная подложка под ней.
    expect(outline.polygons).toHaveLength(2);

    fake.removeToken('token-ogre');
    fake.emit('token:deleted', 'scene', 'token-ogre');
    expect(outline.polygons).toHaveLength(0);

    fake.addToken(...place('ogre', 100));
    // Линия и тёмная подложка под ней.
    expect(outline.polygons).toHaveLength(2);
  });

  it('пропадает с концом боя', () => {
    const { setEncounter, emit, walk, isShown } = setup();
    setEncounter(encounter(0));
    walk('ogre', 100);
    emit('combat:ended', 'fight');
    expect(isShown()).toBe(false);
  });

  it('рисуется только на своём этаже', () => {
    const { setEncounter, walk, isShown, viewFloor } = setup();
    setEncounter(encounter(0));
    walk('ogre', 100);
    viewFloor('attic');
    expect(isShown()).toBe(false);
    viewFloor('base');
    expect(isShown()).toBe(true);
  });

  it('смена этажа: лишней линии нет, а путь до лестницы остаётся', () => {
    vi.useFakeTimers();
    const fake = createApi({}, { hasLag: true });
    stop = turnOrigin.start(fake.api);
    fake.addToken(...place('ogre'));
    const layer = fake.openFloor('turn-origin');
    const move = (x: number, floorId: string) => {
      fake.api.tokens.move('scene', 'token-ogre', { x, y: 25 }, { floorId });
      vi.advanceTimersByTime(50);
      fake.emit('token:floor-changed', 'scene', 'token-ogre', floorId);
    };
    // Под каждой линией лежит тёмная подложка.
    const lines = () => layer.visible()[0]!.polygons.length / 2;

    fake.setEncounter(encounter(0));
    move(525, 'attic');
    expect(layer.visible()[0]!.strokes).toBe(1);
    expect(lines()).toBe(0);

    fake.setEncounter(encounter(1));
    move(25, 'base');
    fake.setEncounter(encounter(0, { round: 2 }));
    move(325, 'base');
    vi.advanceTimersByTime(5000);
    // Поднялся по лестнице, не сходя с места.
    fake.emit('token:floor-changed', 'scene', 'token-ogre', 'attic');
    expect(lines()).toBe(1);
    vi.useRealTimers();
  });

  it('на квадратной сетке у каждой клетки подложка и рамка, но только на своём этаже', () => {
    const fake = createApi();
    stop = turnOrigin.start(fake.api);
    fake.addToken(...place('ogre'));
    const settings = { shape: 'square', cellSize: 50, scale: 5, units: 'ft' };
    const outline = fake.openFloor('turn-origin', 'base', settings).visible()[0]!;
    fake.setEncounter(encounter(0));
    fake.api.tokens.move('scene', 'token-ogre', { x: 125, y: 25 });
    const cells = outline.polygons.length;
    expect(cells).toBeGreaterThan(1);
    // Рамка у каждой клетки и ещё одна — у места начала хода.
    expect(outline.rects).toHaveLength(cells + 1);
    expect(outline.strokes).toBe(cells + 1);
    expect(outline.colors.filter((it) => it === 0x14161c)).toHaveLength(cells);
    fake.viewFloor('attic');
    expect([outline.polygons, outline.rects]).toEqual([[], []]);
  });

  it('без сетки место начала хода с подложкой, на чужом этаже его нет', () => {
    const { setEncounter, walk, viewFloor, openFloor } = setup();
    const outline = openFloor('turn-origin').visible()[0]!;
    setEncounter(encounter(0));
    walk('ogre', 100);
    expect(outline.rects).toHaveLength(2);
    viewFloor('attic');
    expect(outline.rects).toEqual([]);
  });

  it('подписывает пройденное там, где токен стоит сейчас', () => {
    const fake = createApi();
    stop = turnOrigin.start(fake.api);
    fake.addToken(...place('ogre'));
    const settings = { shape: 'square', cellSize: 50, scale: 5, units: 'ft' };
    const { labels } = fake.openFloor('turn-origin-distance', 'base', settings);
    const shown = () => labels.filter(({ visible }) => visible).map(({ text }) => text);

    fake.setEncounter(encounter(0));
    expect(shown()).toEqual([]);
    fake.api.tokens.move('scene', 'token-ogre', { x: 225, y: 25 });
    fake.api.tokens.move('scene', 'token-ogre', { x: 225, y: 125 });
    expect(shown()).toEqual(['30 фт']);
    expect(labels[0]!.place.x).toBe(225);
    fake.viewFloor('attic');
    expect(shown()).toEqual([]);
    fake.viewFloor('base');
    fake.emit('combat:ended', 'fight');
    expect(shown()).toEqual([]);
  });

  it('вошли посреди хода — считает с этого места', () => {
    const fake = createApi();
    fake.setEncounter(encounter(0));
    stop = turnOrigin.start(fake.api);
    fake.addToken(...place('ogre'));
    const settings = { shape: 'square', cellSize: 50, scale: 5, units: 'ft' };
    const { labels } = fake.openFloor('turn-origin-distance', 'base', settings);
    fake.api.tokens.move('scene', 'token-ogre', { x: 125, y: 25 });
    expect(labels[0]!.text).toBe('10 фт');
  });

  it('путь обратно складывается, а быстрая поправка — нет', () => {
    vi.useFakeTimers();
    const fake = createApi();
    stop = turnOrigin.start(fake.api);
    fake.addToken(...place('ogre'));
    const settings = { shape: 'square', cellSize: 50, scale: 5, units: 'ft' };
    const { labels } = fake.openFloor('turn-origin-distance', 'base', settings);
    const go = (cell: number, pause: number) => {
      vi.advanceTimersByTime(pause);
      fake.api.tokens.move('scene', 'token-ogre', { x: 25 + cell * 50, y: 25 });
      return labels[0]!.visible ? labels[0]!.text : null;
    };
    fake.setEncounter(encounter(0));
    expect([go(4, 0), go(6, 9000), go(4, 9000), go(0, 9000)]).toEqual([
      '20 фт',
      '30 фт',
      '40 фт',
      '60 фт',
    ]);
    // Промахнулся и отменил два раза подряд.
    expect([go(2, 9000), go(3, 9000), go(2, 1000), go(0, 1000)]).toEqual([
      '70 фт',
      '75 фт',
      '70 фт',
      '60 фт',
    ]);
    fake.setEncounter(encounter(1));
    fake.setEncounter(encounter(0, { round: 2 }));
    expect([go(5, 9000), go(0, 1000)]).toEqual(['25 фт', null]);
    vi.useRealTimers();
  });

  it('перенос на другой этаж над прежним местом — не поправка', () => {
    vi.useFakeTimers();
    const fake = createApi({}, { hasLag: true });
    stop = turnOrigin.start(fake.api);
    fake.addToken(...place('ogre'));
    const settings = { shape: 'square', cellSize: 50, scale: 5, units: 'ft' };
    const { labels } = fake.openFloor('turn-origin-distance', 'base', settings);
    fake.viewFloor('attic');
    fake.setEncounter(encounter(0));
    fake.api.tokens.move('scene', 'token-ogre', { x: 225, y: 25 });
    vi.advanceTimersByTime(1000);
    fake.api.tokens.move('scene', 'token-ogre', { x: 25, y: 25 }, { floorId: 'attic' });
    vi.advanceTimersByTime(50);
    fake.emit('token:floor-changed', 'scene', 'token-ogre', 'attic');
    expect(labels.at(-1)!.text).toBe('40 фт');
    vi.useRealTimers();
  });

  it('игроку не выдаёт, где стояло чудовище', () => {
    const { setEncounter, walk, isShown } = setup(false);
    setEncounter(encounter(0));
    walk('ogre', 100);
    expect(isShown()).toBe(false);
    setEncounter(encounter(2));
    walk('hero', 100);
    expect(isShown()).toBe(true);
  });
});

describe('клетки и подпись пути', () => {
  const grid = { shape: 'square', cellSize: 50, scale: 5, units: 'ft' };
  const mover = (movement: object) => ({ system: { movement } });
  const line = (...cells: number[]) => cells.map((cell) => ({ x: cell * 50, y: 0 }));

  it('скорость берёт самую большую и переводит в клетки', () => {
    expect(readSpeed(mover({ walk: 30, fly: 60, units: 'ft' }), grid)).toBe(12);
    expect(readSpeed(mover({ walk: 9, units: 'm' }), grid)).toBeCloseTo(6);
    expect(
      readSpeed(mover({ walk: 30, units: 'ft' }), { ...grid, units: 'm', scale: 1.5 }),
    ).toBeCloseTo(6);
  });

  it.each([
    ['нет данных', null, grid],
    ['другая система', { system: { speed: 30 } }, grid],
    ['скорость ноль', mover({ walk: 0, units: 'ft' }), grid],
    ['незнакомые единицы', mover({ walk: 30, units: 'hex' }), grid],
    ['гексы', mover({ walk: 30, units: 'ft' }), { ...grid, shape: 'hex' }],
    ['сетка неизвестна', mover({ walk: 30, units: 'ft' }), undefined],
  ])('%s — скорости нет', (_, entity, settings) => {
    expect(readSpeed(entity, settings)).toBeNull();
  });

  const trace = (places: Array<{ x: number; y: number }>, size = 50, speed: number | null = 6) =>
    tracePath(
      places.map((it) => ({ ...it, floorId: 'base' })),
      size,
      speed,
      grid,
      'base',
    );

  it('цвет клеток меняется посреди перехода и копится за весь ход', () => {
    const cells = trace(line(0, 4, 14));
    expect(cells.map(({ x }) => x / 50)).toEqual([...Array(15).keys()]);
    const colors = [WITHIN_SPEED, WITH_DASH, TOO_FAR].map(
      (color) => cells.filter((it) => it.color === color).length,
    );
    expect(colors).toEqual([7, 6, 2]);
  });

  it('клетка на обратном пути одна и с последним цветом', () => {
    const cells = trace(line(0, 4, 0));
    expect(cells).toHaveLength(5);
    expect(cells.find(({ x }) => x === 0)!.color).toBe(WITH_DASH);
  });

  it('большой токен занимает все свои клетки, без скорости цвета нет', () => {
    const cells = trace(line(0, 1), 100, null);
    expect(cells.map(({ x, y }) => `${x / 50}:${y / 50}`).sort()).toEqual([
      '0:0',
      '0:1',
      '1:0',
      '1:1',
      '2:0',
      '2:1',
    ]);
    expect(cells.every(({ color }) => color === null)).toBe(true);
  });

  it('берёт только нужный этаж, сдвиг сетки учитывает', () => {
    const at = (x: number, floorId: string) => ({ x, y: 10, floorId });
    const places = [at(10, 'base'), at(60, 'base'), at(60, 'attic'), at(110, 'attic')];
    const cells = tracePath(places, 50, null, { ...grid, offsetX: 10, offsetY: 10 }, 'attic');
    expect(cells.map(({ x, y }) => [x, y])).toEqual([
      [60, 10],
      [110, 10],
    ]);
  });

  it.each([
    ['в пределах скорости', line(0, 4), 6, grid, '20 / 30 фт', WITHIN_SPEED],
    ['ровно скорость', line(0, 4, 6), 6, grid, '30 / 30 фт', WITHIN_SPEED],
    ['туда и обратно складывается', line(0, 4, 0), 6, grid, '40 / 30 фт', WITH_DASH],
    ['дальше «Рывка»', line(0, 13), 6, grid, '65 / 30 фт', TOO_FAR],
    ['метры', line(0, 3), 6, { ...grid, scale: 1.5, units: 'm' }, '4,5 / 9 м', WITHIN_SPEED],
    ['скорость неизвестна', line(0, 3), null, grid, '15 фт', null],
  ])('подпись: %s', (_, places, speed, settings, text, color) => {
    expect(describePath(places, speed, settings)).toEqual({ text, color });
  });

  it('на гексах подписи нет', () => {
    expect(describePath(line(0, 3), 6, { ...grid, shape: 'hex' })).toBeNull();
  });

  it('ровно на скорости ещё зелёный, диагональ — одна клетка', () => {
    const cells = trace([
      { x: 0, y: 0 },
      { x: 300, y: 300 },
    ]);
    expect(cells).toHaveLength(7);
    expect(new Set(cells.map(({ color }) => color))).toEqual(new Set([WITHIN_SPEED]));
  });
});

describe('выделенных в бой', () => {
  function setup(isGM = true) {
    const fake = createApi({}, { isGM });
    stop = addSelected.start(fake.api);
    for (const id of ['hero', 'ogre', 'rat']) fake.addToken(...place(id));
    const press = () => fake.keys.get('b')!.handler();
    const select = (...ids: string[]) =>
      fake.emit(
        'token:selected',
        'scene',
        ids.map((id) => `token-${id}`),
      );
    return { ...fake, press, select };
  }

  const entry = (actorId: string) => ({ ...ogre, actorId });

  it('добавляет в идущий бой только новых и сообщает, когда они там', async () => {
    const { setEncounter, select, press, calls, notices } = setup();
    setEncounter(encounter(0, { entries: [ogre] }));
    select('ogre', 'hero');
    press();
    await flushPromises();
    expect(calls).toEqual([['combat.add', ['hero']]]);
    expect(notices).toEqual([]);
    setEncounter(encounter(0, { entries: [ogre, entry('hero')] }));
    await flushPromises();
    expect(notices).toEqual(['Добавлено в бой: Участников: 1']);
  });

  it('сначала начинает бой, если его нет', async () => {
    const { setEncounter, select, press, calls } = setup();
    select('hero', 'rat');
    press();
    expect(calls).toEqual([['combat.start']]);
    // `combat:started` приходит не всегда.
    setEncounter(encounter(-1, { entries: [] }));
    await flushPromises();
    expect(calls.slice(1)).toEqual([['combat.add', ['hero', 'rat']]]);
  });

  it('нажатия до ответа сервера складывает, а бой начинает один раз', async () => {
    const { setEncounter, select, press, calls } = setup();
    select('hero');
    press();
    select('rat');
    press();
    setEncounter(encounter(-1, { entries: [] }));
    await flushPromises();
    expect(calls).toEqual([['combat.start'], ['combat.add', ['hero', 'rat']]]);

    // Нажатие, пока сервер добавляет прежних.
    select('ogre');
    press();
    await flushPromises();
    expect(calls).toHaveLength(2);
    setEncounter(encounter(-1, { entries: [entry('hero'), entry('rat')] }));
    await flushPromises();
    expect(calls.at(-1)).toEqual(['combat.add', ['ogre']]);
  });

  it('вместе с отрядом бой начинает один раз', async () => {
    const { api, select, press, setEncounter, calls } = setup();
    select('hero');
    press();
    const joining = joinCombat(api, ['copy'], new AbortController().signal);
    setEncounter(encounter(-1, { entries: [] }));
    await flushPromises();
    setEncounter(encounter(-1, { entries: [entry('hero'), entry('copy')] }));
    expect(await joining).toBe(0);
    expect(calls.map(([name]) => name)).toEqual([
      'combat.start',
      'combat.add',
      'combat.add',
      'combat.roll',
    ]);
  });

  it('говорит, если сервер не ответил, и потом пробует снова', async () => {
    vi.useFakeTimers();
    const { select, press, setEncounter, calls, notices, hooks } = setup();
    const before = hooks.size;
    select('hero');
    press();
    await vi.advanceTimersByTimeAsync(5000);
    expect(notices).toEqual(['Бой не начался: Сервер не ответил. Попробуйте ещё раз']);
    expect(hooks.size).toBe(before);
    press();
    expect(calls).toEqual([['combat.start'], ['combat.start']]);

    setEncounter(encounter(-1, { entries: [] }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(notices.at(-1)).toContain('Не все попали в бой: Сервер подтвердил 0 из 1');
    vi.useRealTimers();
  });

  it('выключенная посреди ожидания никого не добавляет', async () => {
    const { select, press, setEncounter, calls, notices, hooks } = setup();
    select('hero');
    press();
    stop();
    expect(hooks.size).toBe(0);
    setEncounter(encounter(-1, { entries: [] }));
    await flushPromises();
    expect([calls, notices]).toEqual([[['combat.start']], []]);
  });

  it('без выделения подсказывает, что делать', () => {
    const { press, calls, notices } = setup();
    press();
    expect(calls).toEqual([]);
    expect(notices).toEqual(['Сначала выделите токены']);
  });

  it('говорит о токенах без персонажа и существа', () => {
    const { addToken, emit, press, calls, notices } = setup();
    addToken({ sceneId: 'scene', tokenId: 'barrel' }, { x: 0, y: 0 });
    emit('token:selected', 'scene', ['barrel']);
    press();
    expect(calls).toEqual([]);
    expect(notices.at(-1)).toContain('У этих токенов нет персонажа или существа');
    emit('token:selected', 'scene', ['barrel', 'token-hero']);
    press();
    expect(notices.at(-1)).toContain('Токенов без персонажа или существа: 1');
    expect(calls).toEqual([['combat.start']]);
  });

  it('показывает причину отказа', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { api, select, press, notices } = setup();
    api.combat.start = () => {
      throw new Error('Недостаточно прав');
    };
    select('hero');
    press();
    await flushPromises();
    expect(notices).toEqual(['Не удалось добавить в бой: Недостаточно прав']);
    vi.restoreAllMocks();
  });

  describe('пункт меню', () => {
    const context = (id: string) => ({ sceneId: 'scene', tokenId: `token-${id}` });

    it('добавляет всех выделенных, если нажали по одному из них', async () => {
      const { setEncounter, select, menu, calls } = setup();
      setEncounter(encounter(0, { entries: [ogre] }));
      select('hero', 'rat');
      void menu.get('add-to-combat')!.onSelect(context('rat'));
      await flushPromises();
      expect(calls).toEqual([['combat.add', ['hero', 'rat']]]);
    });

    it('токен вне выделения добавляет один', async () => {
      const { setEncounter, select, menu, calls } = setup();
      setEncounter(encounter(0, { entries: [ogre] }));
      select('hero');
      void menu.get('add-to-combat')!.onSelect(context('rat'));
      await flushPromises();
      expect(calls).toEqual([['combat.add', ['rat']]]);
    });

    it('виден, только если есть кого добавить', () => {
      const { setEncounter, select, menu } = setup();
      const { isVisible, gmOnly } = menu.get('add-to-combat')!;
      expect(gmOnly).toBe(true);
      setEncounter(encounter(0, { entries: [ogre] }));
      expect([isVisible!(context('ogre')), isVisible!(context('rat'))]).toEqual([false, true]);
      select('ogre', 'hero');
      expect(isVisible!(context('ogre'))).toBe(true);
    });
  });

  it('у игрока нет ни клавиши, ни пункта меню', () => {
    const { keys, menu } = setup(false);
    expect([keys.size, menu.size]).toEqual([0, 0]);
  });
});

describe('выбывшие', () => {
  async function setup(isGM = true) {
    const fake = createApi({}, { isGM });
    stop = removeDefeated.start(fake.api);
    for (const id of ['hero', 'ogre', 'rat']) fake.addToken(...place(id));
    const probe = (id: string, current: number) =>
      mount(fake.displays.get('defeated-health')!, { props: health(id, current) as object });
    /** Второе нажатие после того, как предупреждение прочли. */
    const confirm = async (button: Pick<DOMWrapper<Element>, 'trigger'>) => {
      const now = Date.now();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now + DOUBLE_CLICK);
      await button.trigger('click');
      clock.mockRestore();
    };
    return { ...fake, probe, confirm };
  }

  it('кнопка убирает выбывших существ, но не персонажей игроков', async () => {
    const { setEncounter, probe, slots, calls, notices, change, confirm } = await setup();
    expect(slots.has('toolbar:buttons')).toBe(false);
    setEncounter(encounter(0));
    await nextTick();
    change('remove-defeated-from', 'scene');
    const button = mount(slots.get('toolbar:buttons')!).get('button');
    await button.trigger('click');
    expect(notices.at(-1)).toContain('Выбывших существ не видно');

    probe('hero', 0);
    await nextTick();
    await button.trigger('click');
    expect(notices.at(-1)).toContain('персонажи игроков');
    expect(calls).toEqual([]);
    expect(button.classes()).toContain('qol-tool--muted');

    probe('ogre', 0);
    probe('rat', 3);
    await nextTick();
    expect(button.attributes('aria-label')).toBe('Убрать выбывших из боя и со сцены: 1');
    expect(button.text()).toBe('1');
    await button.trigger('click');
    expect(calls).toEqual([]);
    expect(notices.at(-1)).toContain('Нажмите ещё раз');
    expect(button.attributes('aria-label')).toBe('Нажмите ещё раз, чтобы удалить токены: 1');
    // Двойной щелчок подтверждением не считается.
    await button.trigger('click');
    expect(calls).toEqual([]);
    await confirm(button);
    expect(calls).toEqual([
      ['combat.remove', 'ogre'],
      ['tokens.remove', 'scene', 'token-ogre'],
    ]);
  });

  it('второе нажатие не считается, если прошло время или выбыл кто-то ещё', async () => {
    vi.useFakeTimers();
    try {
      const { setEncounter, probe, slots, calls, change } = await setup();
      setEncounter(encounter(0));
      change('remove-defeated-from', 'scene');
      probe('ogre', 0);
      await nextTick();
      const button = mount(slots.get('toolbar:buttons')!).get('button');
      await button.trigger('click');
      await vi.advanceTimersByTimeAsync(CONFIRM_TIME);
      await button.trigger('click');
      probe('rat', 0);
      await nextTick();
      await button.trigger('click');
      expect(calls).toEqual([]);
      await vi.advanceTimersByTimeAsync(DOUBLE_CLICK);
      await button.trigger('click');
      expect(calls.filter(([name]) => name === 'tokens.remove')).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('участника с двумя ходами считает и убирает один раз', async () => {
    const { setEncounter, probe, slots, calls } = await setup();
    setEncounter(encounter(0, { entries: [ogre, { ...ogre, entryId: 'extra' }, rat] }));
    probe('ogre', 0);
    await nextTick();
    const button = mount(slots.get('toolbar:buttons')!).get('button');
    expect(button.text()).toBe('1');
    await button.trigger('click');
    expect(calls).toEqual([['combat.remove', 'ogre']]);
  });

  it('пока не попросили, токены со сцены не трогает', async () => {
    const { setEncounter, probe, slots, calls } = await setup();
    setEncounter(encounter(0));
    probe('ogre', 0);
    await nextTick();
    const button = mount(slots.get('toolbar:buttons')!).get('button');
    expect(button.attributes('aria-label')).toBe('Убрать выбывших из боя: 1');
    await button.trigger('click');
    expect(calls).toEqual([['combat.remove', 'ogre']]);
  });

  it.each([
    ['участника', 'combat', 'ogre'],
    ['токена', 'tokens', 'token-ogre'],
  ] as const)('отказ у одного %s не мешает остальным', async (_, owner, refused) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { api, setEncounter, probe, slots, calls, notices, change, confirm } = await setup();
    const { remove } = api[owner] as { remove(...args: string[]): void };
    (api[owner] as { remove(...args: string[]): void }).remove = (...args) => {
      if (args.includes(refused)) throw new Error('Нет связи');
      remove(...args);
    };
    setEncounter(encounter(0));
    change('remove-defeated-from', 'scene');
    probe('ogre', 0);
    probe('rat', 0);
    await nextTick();
    const button = mount(slots.get('toolbar:buttons')!).get('button');
    await button.trigger('click');
    await confirm(button);
    expect(calls).toContainEqual(['combat.remove', 'rat']);
    expect(calls).toContainEqual(['tokens.remove', 'scene', 'token-rat']);
    expect(calls).not.toContainEqual(['tokens.remove', 'scene', 'token-ogre']);
    expect(notices.at(-1)).toBe('Не удалось убрать: 1 из 2: Нет связи');
    vi.restoreAllMocks();
  });

  it('отказ на одном токене не оставляет другие токены того же существа', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { api, addToken, setEncounter, probe, slots, calls, notices, change, confirm } =
      await setup();
    addToken({ sceneId: 'scene', tokenId: 'twin' }, { x: 0, y: 0, actorId: 'ogre' });
    const { remove } = api.tokens;
    api.tokens.remove = (sceneId, tokenId) => {
      if (tokenId === 'token-ogre') throw new Error('Нет связи');
      return remove(sceneId, tokenId);
    };
    setEncounter(encounter(0));
    change('remove-defeated-from', 'scene');
    probe('ogre', 0);
    await nextTick();
    const button = mount(slots.get('toolbar:buttons')!).get('button');
    await button.trigger('click');
    await confirm(button);
    expect(calls).toContainEqual(['tokens.remove', 'scene', 'twin']);
    expect(notices.at(-1)).toBe('Не удалось убрать: 1 из 1: Нет связи');
    vi.restoreAllMocks();
  });

  it('кнопка пропадает, когда бой кончился', async () => {
    const { setEncounter, emit, slots } = await setup();
    setEncounter(encounter(0));
    await nextTick();
    expect(slots.has('toolbar:buttons')).toBe(true);
    emit('combat:ended', 'fight');
    await nextTick();
    expect(slots.has('toolbar:buttons')).toBe(false);
  });

  it('у игрока кнопки нет', async () => {
    const { displays } = await setup(false);
    expect(displays.size).toBe(0);
  });
});
