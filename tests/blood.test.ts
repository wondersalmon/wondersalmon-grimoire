// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Component } from 'vue';

import { blood } from '../src/blood';
import { colorOf, readKind } from '../src/blood/creature';
import { MAX_STAINS } from '../src/blood/floorStains';
import { createSplat } from '../src/blood/splat';
import type { EntityResource, TokenDisplayProps } from '../src/shared/vttg';
import { createApi } from './fakeApi';

const MODULE_ID = 'wondersalmon-grimoire';
const SLOT = 'toolbar:buttons';
const token = { sceneId: 'scene', tokenId: 'dragon' };

const hits = (current: number, max = 10): EntityResource => ({
  key: 'hp',
  label: 'Хиты',
  current,
  max,
  health: true,
});

const display = (patch: Partial<TokenDisplayProps> = {}): TokenDisplayProps => ({
  tokenId: token.tokenId,
  entity: { system: { type: 'undead' } },
  resources: [hits(10)],
  primaryResource: hits(10),
  mode: 'text',
  isGM: false,
  canControl: false,
  ...patch,
});

let cleanup = () => {};
afterEach(() => cleanup());

function setup() {
  const fake = createApi({}, { moduleId: MODULE_ID });
  const stop = blood.start(fake.api);
  const floor = fake.openFloor('blood');
  fake.addToken(token, { x: 100, y: 200 });
  const mountProbe = (patch?: Partial<TokenDisplayProps>) =>
    mount(fake.displays.get('blood-health')!, { props: display(patch) });
  const probe = mountProbe();
  cleanup = () => {
    probe.unmount();
    stop();
  };
  const setHits = async (current: number, max?: number) => {
    await probe.setProps({ resources: [hits(current, max)] });
    await flushPromises();
  };
  const stains = (floorId = 'base') => {
    const data = fake.floors.get(floorId)?.moduleData?.['wondersalmon-grimoire'];
    return (data as { blood: Array<Record<string, unknown>> } | undefined)?.blood ?? [];
  };
  return { ...fake, stop, floor, probe, mountProbe, setHits, stains };
}

describe('пятна крови', () => {
  it('оставляет каждый удар, после которого меньше половины здоровья', async () => {
    const { floor, setHits } = setup();
    await flushPromises();
    const counts = [];
    for (const current of [6, 5, 4, 4, 1, 0]) {
      await setHits(current);
      counts.push(floor.visible().length);
    }
    expect(counts).toEqual([0, 0, 1, 1, 2, 3]);
  });

  it('не пропадают после лечения, ухода и удаления токена', async () => {
    const { floor, moveToken, removeToken, setHits } = setup();
    await setHits(4);
    await setHits(10);
    moveToken(token.tokenId, { x: 500, y: 700 });
    removeToken(token.tokenId);
    await flushPromises();
    expect(floor.visible()).toHaveLength(1);
  });

  it('ложатся под центр токена, а сильный удар даёт пятно крупнее', async () => {
    const { setHits, stains } = setup();
    await setHits(4);
    await setHits(10);
    await setHits(0);
    const [weak, strong] = stains();
    expect(weak).toMatchObject({ x: 125, y: 225, kind: 'undead' });
    expect(strong!.radius).toBeGreaterThan(weak!.radius as number);
  });

  it('красятся по типу существа', async () => {
    const { floor, setHits } = setup();
    await setHits(4);
    expect(new Set(floor.visible()[0]!.colors)).toEqual(new Set([colorOf('undead')]));
  });

  it('не появляются у раненого токена, пока его снова не ударят', async () => {
    const { floor, addToken, mountProbe } = setup();
    addToken({ sceneId: 'scene', tokenId: 'goblin' });
    const probe = mountProbe({ tokenId: 'goblin', resources: [hits(3)] });
    await flushPromises();
    expect(floor.visible()).toHaveLength(0);

    await probe.setProps({ resources: [hits(2)] });
    await flushPromises();
    expect(floor.visible()).toHaveLength(1);
    probe.unmount();
  });

  it('удар по нескольким токенам сразу оставляет пятно под каждым', async () => {
    const { addToken, mountProbe, probe, stains } = setup();
    addToken({ sceneId: 'scene', tokenId: 'hero' }, { x: 0, y: 0 });
    const hero = mountProbe({ tokenId: 'hero', entity: null });
    await flushPromises();
    void probe.setProps({ resources: [hits(1)] });
    void hero.setProps({ resources: [hits(1)] });
    await flushPromises();
    expect(stains().map(({ kind }) => kind)).toEqual(['undead', 'humanoid']);
    hero.unmount();
  });

  it('видны на своём этаже и у того, кто открыл сцену позже', async () => {
    const { floors, moveToken, openFloor, setHits } = setup();
    floors.set('roof', { id: 'roof' });
    moveToken(token.tokenId, { x: 0, y: 0, floorId: 'roof' });
    await setHits(4);
    expect(openFloor('blood', 'roof').visible()).toHaveLength(1);
    expect(openFloor('blood').visible()).toHaveLength(0);
  });

  it('игрок видит пятна, но сам не записывает и кнопки не имеет', async () => {
    const { api, slots, displays, decorations, openFloor } = createApi(
      {},
      { isGM: false, moduleId: MODULE_ID },
    );
    const stop = blood.start(api) as () => void;
    cleanup = stop;
    const floor = openFloor('blood');
    expect([slots.has(SLOT), displays.size, decorations.size]).toEqual([false, 0, 0]);

    const stain = { seed: 'a', x: 1, y: 2, radius: 30, kind: 'ooze' };
    await api.scene.floors.update('scene', 'base', {
      moduleData: { 'wondersalmon-grimoire': { blood: [stain, { ...stain, x: 'нет' }, null] } },
    });
    expect(floor.visible()).toHaveLength(1);
  });

  it('скрытый токен не выдают', async () => {
    const { moveToken, setHits, stains } = setup();
    moveToken(token.tokenId, { x: 0, y: 0, hidden: true });
    await setHits(4);
    expect(stains()).toHaveLength(0);
  });

  it('кнопка мастера убирает их со всех этажей и не трогает другие данные', async () => {
    const { floor, floors, setHits, slots, stains } = setup();
    const stain = { seed: 'a', x: 1, y: 2, radius: 30, kind: 'ooze' };
    floors.set('roof', {
      id: 'roof',
      moduleData: { 'wondersalmon-grimoire': { blood: [stain], note: 1 } },
    });
    await setHits(4);
    const button = mount(slots.get(SLOT) as Component);
    await button.find('button').trigger('click');
    await flushPromises();
    expect([floor.visible().length, stains().length, stains('roof').length]).toEqual([0, 0, 0]);
    expect(floors.get('roof')!.moduleData).toEqual({
      'wondersalmon-grimoire': { blood: [], note: 1 },
    });

    await setHits(3);
    expect(floor.visible()).toHaveLength(1);
    button.unmount();
  });

  it('старые уступают место новым', async () => {
    const { floor, setHits, stains } = setup();
    for (let hit = 0; hit < MAX_STAINS + 5; hit += 1) await setHits(1000 - hit, 3000);
    expect(stains()).toHaveLength(MAX_STAINS);
    expect(floor.visible()).toHaveLength(MAX_STAINS);
  });

  it('не теряются, если этажи возвращаются с сервера с опозданием', async () => {
    const { api, floors, emit, setHits, stains } = setup();
    const late: Array<() => void> = [];
    api.scene.floors.update = async (_sceneId, floorId, { moduleData }) => {
      late.push(() => {
        floors.set(floorId, { id: floorId, moduleData });
        emit('floors:changed', 'scene');
      });
    };
    await setHits(4);
    await setHits(3);
    late.shift()!();
    await setHits(2);
    late.forEach((arrive) => arrive());
    expect(stains()).toHaveLength(3);
  });

  it('после очистки не возвращаются со следующим ударом', async () => {
    const { api, floors, setHits, slots, stains } = setup();
    await setHits(4);
    const button = mount(slots.get(SLOT) as Component);
    const late: Array<() => void> = [];
    api.scene.floors.update = async (_sceneId, floorId, { moduleData }) => {
      late.push(() => floors.set(floorId, { id: floorId, moduleData }));
    };
    await button.find('button').trigger('click');
    await setHits(3);
    late.forEach((arrive) => arrive());
    expect(stains()).toHaveLength(1);
    button.unmount();
  });

  it('очистка убирает и те пятна, что уже вытеснены новыми', async () => {
    const { api, floors, setHits, slots, stains } = setup();
    const old = Array.from({ length: MAX_STAINS }, (_, index) => {
      return { seed: `old${index}`, x: 1, y: 2, radius: 30, kind: 'ooze' };
    });
    floors.set('base', { id: 'base', moduleData: { 'wondersalmon-grimoire': { blood: old } } });
    const late: Array<() => void> = [];
    api.scene.floors.update = async (_sceneId, floorId, { moduleData }) => {
      late.push(() => floors.set(floorId, { id: floorId, moduleData }));
    };
    for (const current of [4, 3, 2]) await setHits(current);
    const button = mount(slots.get(SLOT) as Component);
    await button.find('button').trigger('click');
    await flushPromises();
    late.forEach((arrive) => arrive());
    expect(stains()).toHaveLength(0);
    button.unmount();
  });

  it('стёртое другим мастером не возвращается', async () => {
    const { api, floor, setHits, stains } = setup();
    await setHits(4);
    await api.scene.floors.update('scene', 'base', {
      moduleData: { 'wondersalmon-grimoire': { blood: [] } },
    });
    expect(floor.visible()).toHaveLength(0);
    await setHits(3);
    expect(stains()).toHaveLength(1);
  });

  it('при неудачной очистке остаются', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { api, floor, setHits, slots } = setup();
    await setHits(4);
    api.scene.floors.update = async () => {
      throw new Error('forbidden');
    };
    const button = mount(slots.get(SLOT) as Component);
    await button.find('button').trigger('click');
    await flushPromises();
    expect(floor.visible()).toHaveLength(1);
    button.unmount();
    consoleError.mockRestore();
  });

  it('пишутся дальше, если сервер не ответил на запись', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { api, floor, setHits } = setup();
    await flushPromises();
    vi.useFakeTimers();
    const { update } = api.scene.floors;
    api.scene.floors.update = () => new Promise(() => {});
    await setHits(4);
    api.scene.floors.update = update;
    await vi.advanceTimersByTimeAsync(20_000);
    vi.useRealTimers();
    expect([consoleError.mock.calls.length, floor.visible().length]).toEqual([1, 0]);

    await setHits(3);
    expect(floor.visible()).toHaveLength(1);
    consoleError.mockRestore();
  });

  describe('запись опоздала', () => {
    /** Первая запись зависает и применяется, только когда велят. Остальные идут как обычно. */
    async function hang(fake: ReturnType<typeof setup>) {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.useFakeTimers();
      const { api } = fake;
      const { update } = api.scene.floors;
      let arrive = () => {};
      api.scene.floors.update = (...args) =>
        new Promise((resolve) => {
          arrive = () => void update(...args).then(resolve);
        });
      await fake.setHits(4);
      api.scene.floors.update = update;
      await vi.advanceTimersByTimeAsync(20_000);
      vi.useRealTimers();
      return async () => {
        arrive();
        await flushPromises();
      };
    }
    const press = async ({ slots }: ReturnType<typeof setup>) => {
      const button = mount(slots.get(SLOT) as Component);
      await button.find('button').trigger('click');
      await flushPromises();
      button.unmount();
    };
    afterEach(() => vi.restoreAllMocks());

    it('после очистки и нового удара остаётся только новый', async () => {
      const fake = setup();
      const arrive = await hang(fake);
      await press(fake);
      await fake.setHits(3);
      const [fresh] = fake.stains();
      await arrive();
      expect(fake.stains()).toEqual([fresh]);
      expect(fake.floor.visible()).toHaveLength(1);
    });

    it('очистка пустого с виду этажа тоже действует', async () => {
      const fake = setup();
      const arrive = await hang(fake);
      await press(fake);
      await arrive();
      expect(fake.stains()).toEqual([]);
    });

    it('без новых записей своё пятно оставляет', async () => {
      const fake = setup();
      const arrive = await hang(fake);
      await arrive();
      expect(fake.stains()).toHaveLength(1);
    });
  });

  it('сообщает, если стёрлись не на всех этажах', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { api, floors, setHits, slots, stains, notices } = setup();
    const stain = { seed: 'a', x: 1, y: 2, radius: 30, kind: 'ooze' };
    floors.set('roof', { id: 'roof', moduleData: { 'wondersalmon-grimoire': { blood: [stain] } } });
    await setHits(4);
    const { update } = api.scene.floors;
    api.scene.floors.update = async (sceneId, floorId, patch) => {
      if (floorId === 'base') throw new Error('forbidden');
      return update(sceneId, floorId, patch);
    };
    const button = mount(slots.get(SLOT) as Component);
    await button.find('button').trigger('click');
    await flushPromises();
    expect([stains().length, stains('roof').length]).toEqual([1, 0]);
    expect(notices.join()).toContain('Пятна крови убраны не со всех этажей');
    button.unmount();
    vi.restoreAllMocks();
  });

  it('рост максимума и смена существа — не удар', async () => {
    const { floor, probe, setHits } = setup();
    await setHits(4);
    await setHits(4, 20);
    await probe.setProps({ entity: { id: 'wolf' }, resources: [hits(1, 20)] });
    await flushPromises();
    expect(floor.visible()).toHaveLength(1);
  });

  it('удар на ходу оставляет пятно там, куда токен пришёл', async () => {
    const { mountProbe, moveToken, probe, setHits, stains } = setup();
    await setHits(8);
    probe.unmount();
    moveToken(token.tokenId, { x: 500, y: 700 });
    const arrived = mountProbe({ resources: [hits(2)] });
    await flushPromises();
    expect(stains()).toEqual([expect.objectContaining({ x: 525, y: 725 })]);
    arrived.unmount();
  });

  describe('на сцене со зрением игроков', () => {
    function dark(ownerIds: string[], heroX: number) {
      const fake = setup();
      const { getCurrentScene } = fake.api.scene;
      fake.api.scene.getCurrentScene = () => ({
        ...getCurrentScene()!,
        visionSettings: { playerVisionEnabled: true },
      });
      fake.entities.push({ id: 'hero', ownerIds });
      const place = { x: heroX, y: 200, actorId: 'hero' };
      fake.addToken({ sceneId: 'scene', tokenId: 'hero' }, place);
      return fake;
    }

    it.each([
      ['рядом персонаж игрока', ['friend'], 200, 1],
      ['персонаж слишком далеко', ['friend'], 2000, 0],
      ['рядом только существо мастера', [], 200, 0],
    ])('%s', async (_name, ownerIds, heroX, count) => {
      const { setHits, stains } = dark(ownerIds, heroX);
      await setHits(4);
      expect(stains()).toHaveLength(count);
    });
  });

  it('по размеру пятна точный урон не узнать', async () => {
    const radiusAfter = async (left: number) => {
      const { setHits, stains } = setup();
      await setHits(100, 100);
      await setHits(left, 100);
      const [stain] = stains();
      cleanup();
      return stain!.radius;
    };
    expect(await radiusAfter(45)).toBe(await radiusAfter(30));
    expect(await radiusAfter(45)).not.toBe(await radiusAfter(5));
  });

  it('второй мастер не удваивает пятно, а здоровье в данные не попадает', async () => {
    const { api, stains, setHits } = setup();
    const second = createApi({}, { moduleId: MODULE_ID });
    Object.assign(second.api.scene, api.scene);
    second.api.storage = api.storage;
    second.api.hooks = api.hooks;
    const stopSecond = blood.start(second.api);
    second.addToken(token, { x: 100, y: 200 });
    const probe = mount(second.displays.get('blood-health')!, { props: display() });
    await flushPromises();
    await setHits(4);
    await probe.setProps({ resources: [hits(4)] });
    await flushPromises();
    expect(stains()).toHaveLength(1);
    expect(stains()[0]!.seed).toMatch(/^[0-9a-z]+$/);
    probe.unmount();
    stopSecond();
  });

  it('при отказе сервера пишут в консоль и не мешают следующему удару', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { api, floor, setHits } = setup();
    const { update } = api.scene.floors;
    api.scene.floors.update = async () => {
      throw new Error('forbidden');
    };
    await setHits(4);
    expect(consoleError).toHaveBeenCalledTimes(1);
    api.scene.floors.update = update;
    await setHits(3);
    expect(floor.visible()).toHaveLength(1);
    consoleError.mockRestore();
  });

  it('смотрят только на ресурс, который система назвала здоровьем', async () => {
    const { floor, probe } = setup();
    const stress = (current: number) => ({ key: 'stress', label: 'Стресс', current, max: 10 });
    await probe.setProps({ resources: [stress(9)] });
    await probe.setProps({ resources: [stress(1)] });
    await probe.setProps({ resources: [] });
    await flushPromises();
    expect(floor.visible()).toHaveLength(0);
  });

  it('при выключении снимает всё, что зарегистрировал', () => {
    const { stop, layers, displays, decorations, hooks, slots } = setup();
    stop();
    const left = [layers, displays, decorations, hooks, slots].map(({ size }) => size);
    expect(left).toEqual([0, 0, 0, 0, 0]);
  });

  it('при сбое запуска не оставляет следов', () => {
    const { api, layers, displays, decorations, hooks } = createApi({}, { moduleId: MODULE_ID });
    api.canvas.registerTokenDisplay = () => {
      throw new Error('Access denied');
    };
    expect(() => blood.start(api)).toThrow('Access denied');
    const left = [layers, displays, decorations, hooks].map(({ size }) => size);
    expect(left).toEqual([0, 0, 0, 0]);
  });
});

describe('тип крови', () => {
  it.each([
    [{ system: { type: 'undead' } }, 'undead'],
    [{ system: { details: { type: { value: 'Dragon' } } } }, 'dragon'],
    [{ system: { creatureType: ['Средний', 'Нежить'] } }, 'undead'],
    [{ system: { species: { creatureType: 'fey' } } }, 'fey'],
    [{ system: { type: 'beast' } }, 'humanoid'],
    [{ system: { species: null } }, 'humanoid'],
    [{ system: 'строка' }, 'humanoid'],
    [null, 'humanoid'],
  ])('%j → %s', (entity, kind) => expect(readKind(entity)).toBe(kind));

  it('незнакомый красится как обычная кровь', () => {
    expect(colorOf('constructor')).toBe(colorOf('humanoid'));
  });
});

describe('форма пятна', () => {
  it('одинакова у всех участников и разная у разных пятен', () => {
    expect(createSplat('a/1/2', 35)).toEqual(createSplat('a/1/2', 35));
    expect(createSplat('a/1/2', 35)).not.toEqual(createSplat('a/1/3', 35));
  });

  it('не выходит за полтора радиуса', () => {
    for (let seed = 0; seed < 200; seed += 1) {
      const { pool, drops } = createSplat(String(seed), 10);
      for (let index = 0; index < pool.length; index += 2) {
        const reach = Math.hypot(pool[index]!, pool[index + 1]!);
        expect(reach).toBeGreaterThan(3);
        expect(reach).toBeLessThan(15);
      }
      for (const { x, y, radius } of drops) expect(Math.hypot(x, y) + radius).toBeLessThan(15.1);
    }
  });
});
