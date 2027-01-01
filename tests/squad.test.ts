// @vitest-environment happy-dom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { squad } from '../src/squad';
import { createScatter, movePoint, planSquad } from '../src/squad/aim';
import { findNextNumber, toBaseName } from '../src/squad/names';
import type { CanvasGrid, Encounter, Point, SceneToken } from '../src/shared/vttg';
import { createApi, createGrid } from './fakeApi';

const GOBLIN = {
  id: 'goblin',
  name: 'Гоблин-воин',
  system: { hitPoints: { current: 10, max: 10, formula: '3d6' } },
  token: { scale: 1 },
};
const OGRE = { id: 'ogre', name: 'Огр', system: { hitPoints: { max: 59 } }, token: { scale: 2 } };

let stop = () => {};
let screen: VueWrapper | null = null;
afterEach(() => {
  stop();
  screen?.unmount();
  screen = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

const ACTIVE: Encounter = {
  id: 'fight',
  entries: [],
  round: 1,
  currentTurnIndex: -1,
  isActive: true,
};

function setup({ isGM = true, creatures = [GOBLIN, OGRE] as object[] | null } = {}) {
  const fake = createApi({}, { isGM });
  if (creatures) {
    const store = { currentWorld: { creatures } };
    vi.stubGlobal('__VTTHost', { '@/stores/worldStore': { useWorldStore: () => store } });
  }
  stop = squad.start(fake.api) as () => void;

  const context = { grid: createGrid(), getViewedFloorId: () => 'base' };
  const pointer = (x: number, y: number, button = 0) => ({ worldX: x, worldY: y, button });
  const bar = () => document.querySelector<HTMLElement>('.qol-squad');
  async function open(entityId = 'goblin') {
    await fake.menu.get('squad')!.onSelect({ entityId });
    const slot = fake.slots.get('scene:overlay');
    if (!screen && slot) screen = mount(slot, { attachTo: document.body });
    await nextTick();
  }
  const press = async (label: string) => {
    const buttons = [...bar()!.querySelectorAll('button')];
    buttons
      .find((it) => (it.getAttribute('aria-label') ?? it.textContent.trim()) === label)!
      .click();
    await nextTick();
  };
  async function click(x = 500, y = 500) {
    fake.tools.get('squad')!.onPointerDown!(pointer(x, y), context);
    await flushPromises();
  }
  const move = (x: number, y: number) =>
    fake.tools.get('squad')!.onPointerMove!(pointer(x, y), context);
  const key = (name: string, modifiers = {}) =>
    fake.tools.get('squad')!.onKeyDown!(
      { key: name, ctrlKey: false, altKey: false, metaKey: false, ...modifiers },
      context,
    );
  const called = (name: string) =>
    fake.calls.filter(([it]) => it === name).map(([, ...args]) => args);
  const copies = () =>
    called('tokens.placeCopy').map(([, input]) => input as Record<string, unknown>);
  return { ...fake, open, press, click, move, key, bar, called, copies };
}

describe('номера отряда', () => {
  it('имя образца — без номера', () => {
    expect(toBaseName('Гоблин 12')).toBe('Гоблин');
    expect(toBaseName(' Гоблин-воин ')).toBe('Гоблин-воин');
  });

  it('продолжаются с наибольшего у того же имени', () => {
    expect(toBaseName('Модель 2000')).toBe('Модель 2000');
    expect(findNextNumber('Гоблин', [])).toBe(1);
    expect(findNextNumber('Гоблин', ['Гоблин', 'Гоблин 2', 'Гоблин 5', 'Гоблин-воин 9'])).toBe(6);
  });
});

describe('места отряда', () => {
  const plan = (count: number, scale = 1, more = {}) =>
    planSquad({
      point: { x: 510, y: 490 },
      grid: createGrid(),
      count,
      scale,
      scatter: createScatter(),
      taken: [],
      bounds: { width: 1000, height: 1000 },
      ...more,
    });
  const cover = ({ x, y, size }: { x: number; y: number; size: number }) => {
    const cells: string[] = [];
    for (let dx = 0; dx < size; dx += 50)
      for (let dy = 0; dy < size; dy += 50) cells.push(`${x + dx}/${y + dy}`);
    return cells;
  };

  it.each([1, 2, 3])('токены в %i клетки не пересекаются и стоят по сетке', (scale) => {
    const boxes = plan(12, scale);
    expect(boxes).toHaveLength(12);
    const cells = boxes.flatMap(cover);
    expect(new Set(cells).size).toBe(12 * scale * scale);
    expect(boxes.every(({ x, y }) => x % 50 === 0 && y % 50 === 0)).toBe(true);
  });

  it('мелкие занимают клетку целиком', () => {
    expect(new Set(plan(8, 0.5).flatMap(cover)).size).toBe(8);
  });

  it('пока мышь в той же клетке, расклад прежний, а у нового отряда — другой', () => {
    const scatter = createScatter();
    expect(plan(8, 1, { scatter })).toEqual(plan(8, 1, { scatter, point: { x: 540, y: 460 } }));
    const layouts = Array.from({ length: 5 }, () => JSON.stringify(plan(8)));
    expect(new Set(layouts).size).toBeGreaterThan(1);
  });

  it('обходит занятые клетки и край карты', () => {
    const taken = [{ x: 0, y: 0, size: 100 }];
    const boxes = plan(20, 1, {
      point: { x: 10, y: 10 },
      taken,
      bounds: { width: 200, height: 150 },
    });
    expect(boxes).toHaveLength(8);
    expect(boxes.every(({ x, y }) => (x >= 100 || y >= 100) && x < 200 && y < 150)).toBe(true);
  });
});

describe('отряд монстров', () => {
  it('игроку недоступен', () => {
    const { menu, layers } = setup({ isGM: false });
    expect(menu.size).toBe(0);
    expect(layers.size).toBe(0);
  });

  it('щелчок ставит копии с номерами и своими хитами, потом зовёт в бой', async () => {
    const { open, press, click, bar, copies, called, calls, setEncounter, tools } = setup();
    await open();
    await press('В бой');
    expect(calls).toContainEqual(['canvas.activateTool', 'squad']);
    expect(bar()!.textContent).toContain('хиты 3к6 каждому');
    await click();
    expect(bar()).toBeNull();
    expect(tools.size).toBe(0);
    expect(copies()).toHaveLength(5);
    expect(copies()[0]).toMatchObject({
      creatureId: 'goblin',
      hidden: false,
      snap: false,
      resourceOverride: 7,
      floorId: 'base',
    });
    expect(called('creatures.update').map(([, patch]) => (patch as { name: string }).name)).toEqual(
      [1, 2, 3, 4, 5].map((number) => `Гоблин-воин ${number}`),
    );

    expect(called('combat.start')).toHaveLength(1);
    expect(called('combat.add')).toEqual([]);
    setEncounter(ACTIVE);
    await flushPromises();
    const ids = ['copy-1', 'copy-2', 'copy-3', 'copy-4', 'copy-5'];
    expect(called('combat.add')).toEqual([[ids]]);
    // Пока сервер не добавил участников, бросок пропал бы.
    expect(called('combat.roll')).toEqual([]);
    const entries = ids.map((actorId) => ({ actorId, actorName: actorId, total: 0 }));
    setEncounter({ ...ACTIVE, entries });
    await flushPromises();
    expect(called('combat.roll')).toEqual(ids.map((id) => [id]));
  });

  it('берёт число и переключатели с плашки', async () => {
    const { open, press, click, bar, copies, called } = setup();
    await open();
    await press('Меньше');
    await press('Скрыть');
    expect(bar()!.querySelector('input')!.value).toBe('4');
    await click();
    expect(copies().map(({ hidden }) => hidden)).toEqual([true, true, true, true]);
    expect(called('combat.start')).toEqual([]);
  });

  it.each([
    ['50', '20'],
    ['0', '1'],
    ['абв', '1'],
    ['7', '7'],
  ])('число %s понимает как %s', async (typed, count) => {
    const { open, bar } = setup();
    await open();
    const input = bar()!.querySelector('input')!;
    input.value = typed;
    input.dispatchEvent(new Event('change'));
    await nextTick();
    expect(input.value).toBe(count);
  });

  it.each([
    ['12', 12],
    ['25', 20],
  ])('число %s с клавиатуры действует и без Enter', async (typed, count) => {
    const { open, click, bar, copies } = setup();
    await open();
    const input = bar()!.querySelector('input')!;
    // Цифры приходят по одной.
    for (const value of [typed.slice(0, 1), typed]) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
    await click();
    expect(copies()).toHaveLength(count);
  });

  it('«В бой» включено само только во время боя, а вне его помнит выбор', async () => {
    const { open, press, click, bar, called, setEncounter } = setup();
    const isFighting = () =>
      [...bar()!.querySelectorAll('[aria-pressed]')].at(-1)!.getAttribute('aria-pressed');
    await open();
    expect(isFighting()).toBe('false');
    await press('Меньше');
    await click();
    expect(called('combat.start')).toEqual([]);

    setEncounter(ACTIVE);
    await open();
    expect([isFighting(), bar()!.querySelector('input')!.value]).toEqual(['true', '4']);
    await click();
    setEncounter(null);
    await open();
    expect(isFighting()).toBe('false');
    await press('В бой');
    await click();
    await open();
    expect(isFighting()).toBe('true');
  });

  it('второй отряд не встаёт на место первого и продолжает номера', async () => {
    const { open, click, copies, called } = setup();
    for (let index = 0; index < 2; index += 1) {
      await open();
      await click();
    }
    expect(new Set(copies().map(({ x, y }) => `${x}/${y}`)).size).toBe(10);
    const names = called('creatures.update').map(([, patch]) => (patch as { name: string }).name);
    expect(names.at(-1)).toBe('Гоблин-воин 10');
  });

  it('сбой одного имени не мешает остальным и бою', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { api, open, click, called, notices, setEncounter } = setup();
    setEncounter(ACTIVE);
    const { update } = api.creatures;
    api.creatures.update = (id, patch) => {
      if (id === 'copy-2') throw new Error('Нет связи');
      update(id, patch);
    };
    await open();
    await click();
    expect(called('creatures.update')).toHaveLength(4);
    expect(notices.join()).toContain('Не все в отряде получили номера');
    expect(called('combat.add')).toHaveLength(1);
  });

  describe('бой отвечает не так, как ждали', () => {
    const entries = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        actorId: `copy-${index + 1}`,
        actorName: `${index + 1}`,
        total: 0,
      }));
    afterEach(() => vi.useRealTimers());

    it('инициативу получают те, кто в бою, об отставших говорит', async () => {
      vi.useFakeTimers();
      const { open, click, called, notices, setEncounter } = setup();
      setEncounter(ACTIVE);
      await open();
      await click();
      setEncounter({ ...ACTIVE, entries: entries(4) });
      await vi.advanceTimersByTimeAsync(6000);
      expect(called('combat.roll')).toHaveLength(4);
      expect(notices.at(-1)).toContain('Без инициативы: 1 из 5');
    });

    it('сбой одного броска не отменяет остальные', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { api, open, click, called, notices, setEncounter } = setup();
      setEncounter(ACTIVE);
      const { roll } = api.combat;
      api.combat.roll = (id) => {
        if (id === 'copy-1') throw new Error('Нет связи');
        roll(id);
      };
      await open();
      await click();
      setEncounter({ ...ACTIVE, entries: entries(5) });
      await flushPromises();
      expect(called('combat.roll')).toHaveLength(4);
      expect(notices.at(-1)).toContain('Без инициативы: 1 из 5');
    });

    it('если бой не начать, говорит об этом и не оставляет подписок', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { api, open, press, click, hooks, notices } = setup();
      const before = hooks.size;
      api.combat.start = () => {
        throw new Error('Нет прав');
      };
      await open();
      await press('В бой');
      await click();
      expect(notices.join()).toContain('Отряд на карте, но в бой не попал');
      expect(hooks.size).toBe(before);
    });

    it('выключенная функция боя уже не дожидается', async () => {
      const { open, press, click, called, hooks, setEncounter } = setup();
      await open();
      await press('В бой');
      await click();
      stop();
      await flushPromises();
      expect(hooks.size).toBe(0);
      setEncounter(ACTIVE);
      await flushPromises();
      expect(called('combat.add')).toEqual([]);
    });
  });

  it('номера продолжает после тех, кто на сцене и в бою', async () => {
    const third = { ...GOBLIN, id: 'third', name: 'Гоблин-воин 3' };
    const { open, press, click, addToken, setEncounter, called } = setup({
      creatures: [GOBLIN, third],
    });
    addToken({ sceneId: 'scene', tokenId: 'token' }, { x: 0, y: 0, actorId: 'third' });
    setEncounter({
      ...ACTIVE,
      entries: [{ actorId: 'far', actorName: 'Гоблин-воин 6', total: 3 }],
    });
    await open('third');
    await press('В бой');
    await click();
    expect(called('creatures.update')[0]).toEqual(['copy-1', { name: 'Гоблин-воин 7' }]);
  });

  it('без формулы оставляет хиты из листа, крупных ставит по центру их места', async () => {
    const { open, click, bar, copies } = setup();
    await open('ogre');
    expect(bar()!.textContent).toContain('хиты 59: в листе нет формулы');
    await click();
    // Образец в списке может быть ранен, а копии встают здоровыми.
    expect(copies()[0]!.resourceOverride).toBe(59);
    expect(copies().every(({ x, y }) => Number(x) % 50 === 0 && Number(y) % 50 === 0)).toBe(true);
  });

  it('работает и без стора приложения, только без имён', async () => {
    const { open, click, copies, called } = setup({ creatures: null });
    await open();
    await click();
    expect(copies()).toHaveLength(5);
    expect(called('creatures.update')).toEqual([]);
  });

  it('показывает токены под мышью и убирает их после отмены', async () => {
    const { open, move, press, openFloor, bar, tools, copies } = setup();
    const floor = openFloor('squad-ghosts');
    await open();
    move(500, 500);
    expect(floor.visible()[0]!.strokes).toBe(5);
    await press('Больше');
    expect(floor.visible()[0]!.strokes).toBe(6);
    await press('Отменить');
    expect(floor.visible()[0]!.strokes).toBe(0);
    expect(bar()).toBeNull();
    expect(tools.size).toBe(0);
    expect(copies()).toEqual([]);
  });

  it('внутри клетки места не пересчитывает', async () => {
    const { api, open, move, openFloor } = setup();
    const floor = openFloor('squad-ghosts');
    await open();
    move(510, 510);
    const ghosts = floor.visible()[0]!;
    const clear = vi.spyOn(ghosts, 'clear');
    move(540, 540);
    expect(clear).not.toHaveBeenCalled();
    move(560, 540);
    expect(clear).toHaveBeenCalledOnce();
    // На клетку под прицелом встал чужой токен: мыши достаточно шевельнуться.
    const scene = api.scene.getCurrentScene()!;
    const guest = { id: 'guest', x: 550, y: 500, floorId: 'base' } as SceneToken;
    api.scene.getCurrentScene = () => ({ ...scene, tokens: [...scene.tokens, guest] });
    move(565, 540);
    expect(clear).toHaveBeenCalledTimes(2);
  });

  it('с клавиатуры: стрелки двигают прицел на клетку, Enter ставит', async () => {
    // Без разброса копия встаёт ровно в клетку прицела.
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    onTestFinished(() => random.mockRestore());
    const { open, press, move, key, copies, tools } = setup();
    await open();
    for (let left = 5; left > 1; left -= 1) await press('Меньше');
    move(510, 510);
    expect([key('ArrowRight'), key('ArrowDown'), key('Enter')]).toEqual([true, true, true]);
    await flushPromises();
    expect(copies()).toMatchObject([{ x: 575, y: 575 }]);
    expect(tools.size).toBe(0);
  });

  it('без мыши первый Enter только показывает прицел, чужие клавиши остаются сцене', async () => {
    const { open, key, copies, openFloor } = setup();
    const floor = openFloor('squad-ghosts');
    await open();
    expect([key('Escape'), key('Delete'), key('ArrowLeft', { ctrlKey: true })]).toEqual([
      false,
      false,
      false,
    ]);
    expect(key('Enter')).toBe(true);
    await flushPromises();
    expect(copies()).toEqual([]);
    expect(floor.visible()[0]!.strokes).toBe(5);
    key('Enter');
    await flushPromises();
    expect(copies()).toHaveLength(5);
  });

  it('от обрезанной краем клетки стрелки возвращают прицел', () => {
    const bounds = { width: 1020, height: 1020 };
    const grid = createGrid();
    for (const [there, back] of [
      [1, -1],
      [-1, 1],
    ] as const) {
      let point = { x: 510, y: 510 };
      for (let left = 30; left > 0; left -= 1)
        point = movePoint(point, { x: there, y: 0 }, grid, bounds);
      expect(point.x).toBeGreaterThanOrEqual(0);
      expect(point.x).toBeLessThan(1020);
      const returned = movePoint(point, { x: back, y: 0 }, grid, bounds);
      expect((returned.x - point.x) * back).toBeGreaterThan(0);
      expect(movePoint(point, { x: 0, y: 1 }, grid, bounds).y).toBeGreaterThan(point.y);
    }
  });

  it('прицел не уходит за край карты', () => {
    const bounds = { width: 200, height: 200 };
    const corner = { x: 10, y: 190 };
    expect(movePoint(corner, { x: -1, y: 0 }, createGrid(), bounds)).toEqual(corner);
    expect(movePoint(corner, { x: 0, y: 1 }, createGrid(), bounds)).toEqual(corner);
    expect(movePoint(corner, { x: 1, y: 0 }, createGrid(), bounds)).toEqual({ x: 75, y: 190 });
  });

  it.each([
    ['острым', 'y'],
    ['плоским', 'x'],
  ] as const)('на гексах с %s верхом стрелка не пропускает клетки', (_, axis) => {
    const size = 50;
    const across = axis === 'y' ? 'x' : 'y';
    /** Ряды идут вдоль `axis` через три четверти высоты гекса, нечётные сдвинуты на полклетки. */
    const pitch = size * 0.75 * (2 / Math.sqrt(3));
    const centerOf = ({ row, column }: { row: number; column: number }) =>
      ({ [axis]: row * pitch, [across]: (column + (row % 2) / 2) * size }) as unknown as Point;
    const cellAtPoint = (x: number, y: number) => {
      const cells = Array.from({ length: 400 }, (__, index) => ({
        row: Math.floor(index / 20),
        column: index % 20,
      }));
      // На границе двух гексов погрешность решает то в одну сторону, то в другую.
      const noise = (column: number) => (column % 2) * 1e-6 * Math.sin(x * 7 + y * 7);
      const distance = (cell: (typeof cells)[number]) =>
        Math.hypot(centerOf(cell).x - x, centerOf(cell).y - y) + noise(cell.column);
      return cells.reduce((best, cell) => (distance(cell) < distance(best) ? cell : best));
    };
    const grid = {
      cellAtPoint,
      cellCenter: centerOf,
      cellPolygon: (cell: { row: number; column: number }) => {
        const { x, y } = centerOf(cell);
        return [
          { x: x - size / 2, y },
          { x: x + size / 2, y },
        ];
      },
    } as unknown as CanvasGrid;
    const walk = (step: Point) => {
      let point = centerOf({ row: 4, column: 4 });
      return Array.from({ length: 8 }, () => {
        point = movePoint(point, step, grid, { width: 0, height: 0 });
        return cellAtPoint(point.x, point.y);
      });
    };
    const along = walk({ x: 0, y: 0, [axis]: 1 });
    expect(along.map(({ row }) => row)).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
    expect([3, 4]).toContain(along.at(-1)!.column);
    expect(walk({ x: 0, y: 0, [across]: 1 }).map(({ column }) => column)).toEqual([
      5, 6, 7, 8, 9, 10, 11, 12,
    ]);
  });

  it('Enter на кнопке плашки не доходит до сцены', async () => {
    const { open, bar } = setup();
    await open();
    const heard = vi.fn();
    window.addEventListener('keydown', heard);
    const button = bar()!.querySelector('button')!;
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(heard).not.toHaveBeenCalled();
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(heard).toHaveBeenCalledOnce();
    window.removeEventListener('keydown', heard);
  });

  it('Escape на карте тоже отменяет, а новый выбор заменяет прежний', async () => {
    const { open, tools, bar } = setup();
    await open();
    await open('ogre');
    expect(document.querySelectorAll('.qol-squad')).toHaveLength(1);
    expect(bar()!.textContent).toContain('Огр');
    tools.get('squad')!.onDeactivate!();
    await nextTick();
    expect(bar()).toBeNull();
  });

  it('говорит, если поставить вышло не всех, и в бой зовёт остальных', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { api, open, click, called, notices, setEncounter } = setup();
    setEncounter(ACTIVE);
    const placeCopy = api.tokens.placeCopy;
    let count = 0;
    api.tokens.placeCopy = (...args) => {
      count += 1;
      return count === 2 ? Promise.reject(new Error('Нет связи')) : placeCopy(...args);
    };
    await open();
    await click();
    expect(notices.join()).toContain('Поставлено 4 из 5');
    expect(called('creatures.update').at(-1)).toEqual(['copy-4', { name: 'Гоблин-воин 4' }]);
    expect(called('combat.add')).toEqual([[['copy-1', 'copy-2', 'copy-3', 'copy-4']]]);
  });

  it('заранее говорит, скольким хватит места, а потом — сколько встало', async () => {
    const { api, open, move, press, click, bar, copies, notices } = setup();
    const scene = api.scene.getCurrentScene()!;
    api.scene.getCurrentScene = () => ({ ...scene, width: 150, height: 50, tokens: [] });
    await open();
    await press('В бой');
    expect(bar()!.textContent).not.toContain('Поместится');
    move(10, 10);
    await nextTick();
    expect(bar()!.textContent).toContain('Поместится 3 из 5');
    await click(10, 10);
    expect(copies()).toHaveLength(3);
    expect(notices.join()).toContain('Не всем хватило места: Поставлено 3 из 5');
  });

  it('на полной карте не ставит никого и остаётся открытым', async () => {
    const { api, open, click, bar, copies, notices } = setup();
    const scene = api.scene.getCurrentScene()!;
    const wall = { id: 'wall', x: 0, y: 0 } as SceneToken;
    api.scene.getCurrentScene = () => ({ ...scene, width: 50, height: 50, tokens: [wall] });
    await open();
    await click(10, 10);
    expect(notices.at(-1)).toContain('Здесь нет места');
    expect(copies()).toEqual([]);
    expect(bar()).not.toBeNull();
  });

  it('вместе с функцией убирает плашку, инструмент и пункт меню', async () => {
    const { open, bar, tools, menu, layers, decorations } = setup();
    await open();
    stop();
    await nextTick();
    expect(bar()).toBeNull();
    expect([tools.size, menu.size, layers.size, decorations.size]).toEqual([0, 0, 0, 0]);
  });
});
