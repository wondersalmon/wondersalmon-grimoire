// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { addSelected } from '../src/add-selected';
import { removeDefeated } from '../src/remove-defeated';
import { turnOrigin } from '../src/turn-origin';
import {
  colorPath, describePath,
  readSpeed,
  TOO_FAR,
  WITH_DASH,
  WITHIN_SPEED,
} from '../src/turn-origin/path';
import { turnRing } from '../src/turn-ring';
import { findNextEntry } from '../src/turnOrder';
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
  [{ sceneId: 'scene', tokenId: `token-${id}` }, { x, y: 0, actorId: id }] as const;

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
    for (const [shape, strokes] of [['double', 2], ['glow', 3], ['square', 1]] as const) {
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

describe('откуда начал ход', () => {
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
    const lines = () => layer.visible()[0]!.polygons.length;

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

describe('цвет пройденного пути', () => {
  const grid = { shape: 'square', cellSize: 50, scale: 5, units: 'ft' };
  const mover = (movement: object) => ({ system: { movement } });
  const line = (...cells: number[]) => cells.map((cell) => ({ x: cell * 50, y: 0 }));

  it('скорость берёт самую большую и переводит в клетки', () => {
    expect(readSpeed(mover({ walk: 30, fly: 60, units: 'ft' }), grid)).toBe(12);
    expect(readSpeed(mover({ walk: 9, units: 'm' }), grid)).toBeCloseTo(6);
    expect(readSpeed(mover({ walk: 30, units: 'ft' }), { ...grid, units: 'm', scale: 1.5 })).toBeCloseTo(6);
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

  it('меняется посреди перехода и копится за весь ход', () => {
    const [first, second] = colorPath(line(0, 4, 14), 6, 50);
    expect(first).toEqual([{ from: { x: 0, y: 0 }, to: { x: 200, y: 0 }, color: WITHIN_SPEED }]);
    expect(second!.map(({ to, color }) => [to.x, color])).toEqual([
      [300, WITHIN_SPEED],
      [600, WITH_DASH],
      [700, TOO_FAR],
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
    const [leg] = colorPath([{ x: 0, y: 0 }, { x: 300, y: 300 }], 6, 50);
    expect(leg!.map(({ color }) => color)).toEqual([WITHIN_SPEED]);
  });
});

describe('выделенных в бой', () => {
  function setup(isGM = true) {
    const fake = createApi({}, { isGM });
    stop = addSelected.start(fake.api);
    for (const id of ['hero', 'ogre', 'rat']) fake.addToken(...place(id));
    const press = () => fake.keys.get('b')!.handler();
    const select = (...ids: string[]) =>
      fake.emit('token:selected', 'scene', ids.map((id) => `token-${id}`));
    return { ...fake, press, select };
  }

  it('добавляет в идущий бой только новых', () => {
    const { setEncounter, select, press, calls } = setup();
    setEncounter(encounter(0, { entries: [ogre] }));
    select('ogre', 'hero');
    press();
    expect(calls).toEqual([['combat.add', ['hero']]]);
  });

  it('сначала начинает бой, если его нет', () => {
    const { setEncounter, emit, select, press, calls } = setup();
    select('hero', 'rat');
    press();
    expect(calls).toEqual([['combat.start']]);
    const fight = encounter(-1, { entries: [] });
    setEncounter(fight);
    emit('combat:started', fight);
    expect(calls[1]).toEqual(['combat.add', ['hero', 'rat']]);
    emit('combat:started', fight);
    expect(calls).toHaveLength(2);
  });

  it('без выделения подсказывает, что делать', () => {
    const { press, calls, notices } = setup();
    press();
    expect(calls).toEqual([]);
    expect(notices).toEqual(['Сначала выделите токены']);
  });

  it('показывает причину отказа', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { api, select, press, notices } = setup();
    api.combat.start = () => {
      throw new Error('Недостаточно прав');
    };
    select('hero');
    press();
    expect(notices).toEqual(['Не удалось добавить в бой: Недостаточно прав']);
    vi.restoreAllMocks();
  });

  describe('пункт меню', () => {
    const context = (id: string) => ({ sceneId: 'scene', tokenId: `token-${id}` });

    it('добавляет всех выделенных, если нажали по одному из них', () => {
      const { setEncounter, select, menu, calls } = setup();
      setEncounter(encounter(0, { entries: [ogre] }));
      select('hero', 'rat');
      void menu.get('add-to-combat')!.onSelect(context('rat'));
      expect(calls).toEqual([['combat.add', ['hero', 'rat']]]);
    });

    it('токен вне выделения добавляет один', () => {
      const { setEncounter, select, menu, calls } = setup();
      setEncounter(encounter(0, { entries: [ogre] }));
      select('hero');
      void menu.get('add-to-combat')!.onSelect(context('rat'));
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
    return { ...fake, probe };
  }

  it('кнопка убирает выбывших существ, но не персонажей игроков', async () => {
    const { setEncounter, probe, slots, calls, notices } = await setup();
    expect(slots.has('toolbar:buttons')).toBe(false);
    setEncounter(encounter(0));
    await nextTick();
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
    expect(calls).toEqual([
      ['combat.remove', 'ogre'],
      ['tokens.remove', 'scene', 'token-ogre'],
    ]);
  });

  it('по настройке убирает только из боя', async () => {
    const { setEncounter, probe, slots, calls, change } = await setup();
    setEncounter(encounter(0));
    change('remove-defeated-from', 'combat');
    probe('ogre', 0);
    await nextTick();
    const button = mount(slots.get('toolbar:buttons')!).get('button');
    expect(button.attributes('aria-label')).toBe('Убрать выбывших из боя: 1');
    await button.trigger('click');
    expect(calls).toEqual([['combat.remove', 'ogre']]);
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
