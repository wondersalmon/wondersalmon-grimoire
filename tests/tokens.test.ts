import { afterEach, describe, expect, it, vi } from 'vitest';

import { flushPromises } from '@vue/test-utils';

import { attach } from '../src/attach';
import { gather } from '../src/gather';
import { findPlaces } from '../src/shared/places';
import type { Feature } from '../src/shared/featureRunner';
import { createApi, USER_ID } from './fakeApi';

const stops: Array<() => void> = [];
afterEach(() => stops.splice(0).forEach((stop) => stop()));

function setup(features: Feature[], isGM = true, hasLag = false) {
  const fake = createApi({}, { isGM, hasLag });
  for (const feature of features) stops.push(feature.start(fake.api));
  const add = (id: string, x: number, y = 0, more = {}) =>
    fake.addToken({ sceneId: 'scene', tokenId: id }, { x, y, ...more });
  const select = (...ids: string[]) => fake.emit('token:selected', 'scene', ids);
  const where = (id: string) => {
    const { x, y } = fake.api.scene.getCurrentScene()!.tokens.find((it) => it.id === id)!;
    return [x, y];
  };
  /** Токен передвинул другой участник: хук приходит раньше, чем меняются данные сцены. */
  const walk = async (id: string, x: number, y = 0, more = {}) => {
    const [fromX, fromY] = where(id) as [number, number];
    fake.emit('token:moved', 'scene', id, { x, y }, { x: fromX, y: fromY });
    fake.moveToken(id, { x, y, ...more });
    await Promise.resolve();
  };
  const context = (tokenId: string) => ({ sceneId: 'scene', tokenId });
  return { ...fake, add, select, where, walk, context };
}

describe('места для группы', () => {
  const toCellCenter = ({ x, y }: { x: number; y: number }) => ({
    x: Math.floor(x / 50) * 50 + 25,
    y: Math.floor(y / 50) * 50 + 25,
  });
  const options = {
    point: { x: 510, y: 510 },
    taken: [],
    cellSize: 50,
    bounds: { width: 1000, height: 1000 },
    toCellCenter,
  };

  it('ставит рядом с точкой и не друг на друга', () => {
    const places = findPlaces({ ...options, sizes: [50, 50, 100, 50, 50] });
    expect(places[0]).toMatchObject({ x: 500, y: 500 });
    const covered = places.flatMap((place) => {
      const { x, y, size } = place!;
      return size === 50
        ? [`${x}/${y}`]
        : [x, x + 50].flatMap((left) => [y, y + 50].map((top) => `${left}/${top}`));
    });
    expect(new Set(covered).size).toBe(8);
  });

  it('обходит занятые клетки', () => {
    const taken = [{ x: 500, y: 500, size: 50 }];
    const [place] = findPlaces({ ...options, sizes: [50], taken });
    expect(place).not.toMatchObject({ x: 500, y: 500 });
  });

  it('не выходит за край карты и честно говорит, что места нет', () => {
    const places = findPlaces({
      ...options,
      point: { x: 10, y: 10 },
      sizes: [50, 50, 50, 50, 50],
      bounds: { width: 100, height: 100 },
    });
    expect(places.filter(Boolean)).toHaveLength(4);
    expect(places[4]).toBeNull();
  });
});

describe('собрать группу сюда', () => {
  const point = { sceneId: 'scene', x: 510, y: 510 };

  it('собирает выделенных вокруг точки', () => {
    const { add, select, menu, openFloor, where } = setup([gather]);
    openFloor('gather-grid');
    add('a', 0);
    add('b', 100);
    add('stranger', 500, 500);
    expect(menu.get('gather')!.isVisible!(point)).toBe(false);

    select('a', 'b');
    expect(menu.get('gather')!.isVisible!(point)).toBe(true);
    void menu.get('gather')!.onSelect(point);
    for (const id of ['a', 'b']) {
      const [x, y] = where(id) as [number, number];
      expect(Math.max(Math.abs(x - 500), Math.abs(y - 500))).toBe(50);
    }
    expect(where('a')).not.toEqual(where('b'));
    expect(where('stranger')).toEqual([500, 500]);
  });

  it('переносит на этаж, который на экране', () => {
    const { add, select, menu, openFloor, viewFloor, calls } = setup([gather]);
    openFloor('gather-grid');
    add('a', 0);
    viewFloor('attic');
    select('a');
    void menu.get('gather')!.onSelect(point);
    expect(calls[0]!.at(-1)).toEqual({ animate: false, floorId: 'attic' });
  });

  it('пассажира не ссаживает, если собирают и его носителя', () => {
    const { add, select, menu, openFloor, calls } = setup([gather]);
    openFloor('gather-grid');
    add('ship', 0);
    add('horse', 0, 0, { carriedBy: { tokenId: 'ship' } });
    add('rider', 0, 0, { carriedBy: { tokenId: 'horse' } });
    const moved = () => calls.splice(0).map(([, , id]) => id);
    select('ship', 'rider');
    void menu.get('gather')!.onSelect(point);
    expect(moved()).toEqual(['ship']);
    select('rider');
    void menu.get('gather')!.onSelect(point);
    expect(moved()).toEqual(['rider']);
  });

  it('игроку недоступно', () => {
    expect(setup([gather], false).menu.size).toBe(0);
  });
});

describe('прикрепление', () => {
  async function linked() {
    const fake = setup([attach]);
    fake.add('horse', 100);
    fake.add('rider', 150);
    fake.select('rider');
    await fake.menu.get('attach')!.onSelect(fake.context('horse'));
    fake.calls.length = 0;
    return fake;
  }

  it('прикреплённый токен едет следом на своём месте', async () => {
    const { walk, where } = await linked();
    await walk('horse', 300, 200);
    expect(where('rider')).toEqual([350, 200]);
    await walk('horse', 0);
    expect(where('rider')).toEqual([50, 0]);
  });

  it('связь, которую игрок записал на свой токен сам, не действует', async () => {
    const fake = setup([attach]);
    fake.add('horse', 100);
    fake.add('rider', 150);
    const target = { kind: 'token', id: 'rider', sceneId: 'scene' } as const;
    const link = { carrierId: 'horse', dx: 50, dy: 0 };
    await fake.api.moduleData.set(target, 'attached', link);
    await fake.walk('horse', 300);
    expect(fake.where('rider')).toEqual([150, 0]);
    // Мастер прикрепил сам — теперь едет.
    fake.stored.set('attached:scene/rider', 'horse');
    fake.receive('attached:changed', null);
    await flushPromises();
    await fake.walk('horse', 400);
    expect(fake.where('rider')).toEqual([450, 0]);
  });

  it('прикрепление по кругу никого не возит', async () => {
    const fake = await linked();
    const target = { kind: 'token', id: 'horse', sceneId: 'scene' } as const;
    await fake.api.moduleData.set(target, 'attached', { carrierId: 'rider', dx: 80, dy: 0 });
    fake.stored.set('attached:scene/horse', 'rider');
    fake.receive('attached:changed', null);
    await flushPromises();
    fake.calls.length = 0;
    await fake.walk('horse', 300);
    expect(fake.calls.filter(([name]) => name === 'tokens.move')).toEqual([]);
  });

  it('не едет дважды, если оба токена тащат вместе', async () => {
    const { walk, where, calls } = await linked();
    await walk('rider', 350, 200);
    await walk('horse', 300, 200);
    expect(where('rider')).toEqual([350, 200]);
    expect(calls).toEqual([]);
  });

  it('переходит следом на другой этаж', async () => {
    const { walk, calls } = await linked();
    await walk('horse', 300, 0, { floorId: 'attic' });
    expect(calls[0]!.at(-1)).toEqual({ animate: false, floorId: 'attic' });
  });

  it.each([50, 100])(
    'читает список один раз на токен при смене этажа группой из %i токенов',
    async (size) => {
      vi.useFakeTimers();
      try {
        const fake = setup([attach]);
        for (let i = 0; i < size; i++) fake.add(`token-${i}`, 0);
        await flushPromises();
        const readScene = vi.spyOn(fake.api.scene, 'getCurrentScene');
        for (let i = 0; i < size; i++) {
          const id = `token-${i}`;
          fake.emit('token:moved', 'scene', id, { x: 100, y: 0 }, { x: 0, y: 0 });
          fake.moveToken(id, { x: 100, y: 0, floorId: 'attic' });
          fake.emit('token:floor-changed', 'scene', id, 'attic');
          await vi.advanceTimersByTimeAsync(20);
        }
        expect(readScene).toHaveBeenCalledTimes(size);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('ведёт цепочку на другой этаж без дополнительного таймера', async () => {
    const fake = await linked();
    fake.add('bag', 200);
    fake.select('bag');
    await fake.menu.get('attach')!.onSelect(fake.context('rider'));

    const walk = fake.walk('horse', 300, 0, { floorId: 'attic' });
    fake.emit('token:floor-changed', 'scene', 'horse', 'attic');
    await walk;
    expect(fake.api.scene.getCurrentScene()!.tokens).toMatchObject([
      { id: 'horse', x: 300, floorId: 'attic' },
      { id: 'rider', x: 350, floorId: 'attic' },
      { id: 'bag', x: 400, floorId: 'attic' },
    ]);
    expect(fake.calls.filter(([call]) => call === 'tokens.move')).toHaveLength(2);
  });

  it('открепляется', async () => {
    const { menu, walk, where, context } = await linked();
    expect(menu.get('detach')!.isVisible!(context('horse'))).toBe(false);
    expect(menu.get('detach')!.isVisible!(context('rider'))).toBe(true);
    await menu.get('detach')!.onSelect(context('rider'));
    await walk('horse', 300);
    expect(where('rider')).toEqual([150, 0]);
  });

  const settle = () => new Promise((resolve) => setTimeout(resolve));

  it('в мире, где данные отстают от хука, собранная вместе с носителем остаётся в группе', async () => {
    const fake = setup([attach, gather], true, true);
    fake.openFloor('gather-grid');
    fake.add('cart', 1000, 500);
    fake.add('bag', 750, 400);
    fake.select('bag');
    await fake.menu.get('attach')!.onSelect(fake.context('cart'));

    fake.select('cart', 'bag');
    fake.menu.get('gather')!.onSelect({ sceneId: 'scene', x: 225, y: 225 } as never);
    await settle();
    await settle();
    const [cart, bag] = [fake.where('cart'), fake.where('bag')] as number[][];
    expect(Math.abs(bag![0]! - cart![0]!)).toBeLessThanOrEqual(50);
    expect(Math.abs(bag![1]! - cart![1]!)).toBeLessThanOrEqual(50);
    expect(fake.calls.filter(([name]) => name === 'tokens.move')).toHaveLength(2);
  });

  /** Собирает токены у точки и ждёт, пока данные сцены их догонят. */
  async function gatherAt(fake: ReturnType<typeof setup>, ids: string[], x: number, y: number) {
    fake.select(...ids);
    void fake.menu.get('gather')!.onSelect({ sceneId: 'scene', x, y } as never);
    await settle();
    await settle();
  }
  const offset = (fake: ReturnType<typeof setup>, carrier: string, follower: string) => {
    const [from, to] = [fake.where(carrier), fake.where(follower)] as number[][];
    return [to![0]! - from![0]!, to![1]! - from![1]!];
  };

  it.each([false, true])(
    'собранный без носителя едет за ним с нового места, отставание %s',
    async (lag) => {
      const fake = setup([attach, gather], true, lag);
      fake.openFloor('gather-grid');
      fake.add('boat', 100);
      fake.add('crew', 150);
      fake.select('crew');
      await fake.menu.get('attach')!.onSelect(fake.context('boat'));

      await gatherAt(fake, ['crew'], 525, 25);
      expect(fake.where('crew')).toEqual([500, 0]);
      await fake.walk('boat', 200);
      await settle();
      expect(fake.where('crew')).toEqual([600, 0]);
    },
  );

  it('едет за носителем, даже если перед этим их только что собрали', async () => {
    const fake = setup([attach, gather], true, true);
    fake.openFloor('gather-grid');
    fake.add('sled', 1000, 500);
    fake.add('sack', 750, 400);
    fake.select('sack');
    await fake.menu.get('attach')!.onSelect(fake.context('sled'));
    await gatherAt(fake, ['sled', 'sack'], 225, 225);
    const before = offset(fake, 'sled', 'sack');

    await gatherAt(fake, ['sled'], 1525, 925);
    expect(fake.where('sled')).toEqual([1500, 900]);
    expect(offset(fake, 'sled', 'sack')).toEqual(before);
  });

  it('перетащенный руками носитель не считается перенесённым', async () => {
    const fake = setup([attach, gather]);
    fake.openFloor('gather-grid');
    fake.add('ship', 100);
    fake.add('sailor', 150);
    fake.select('sailor');
    await fake.menu.get('attach')!.onSelect(fake.context('ship'));

    await gatherAt(fake, ['ship', 'sailor'], 525, 25);
    await fake.walk('ship', 1000);
    await gatherAt(fake, ['sailor'], 425, 25);
    await fake.walk('ship', 1100);
    expect(fake.where('sailor')).toEqual([500, 0]);
  });

  it('не выезжает за край карты', async () => {
    const { walk, where } = await linked();
    await walk('horse', 1950);
    expect(where('rider')).toEqual([1950, 0]);
    await walk('horse', 1000);
    expect(where('rider')).toEqual([1050, 0]);
  });

  it('не даёт замкнуть цепочку', async () => {
    const { add, select, menu, context } = await linked();
    add('bag', 200);
    select('bag');
    await menu.get('attach')!.onSelect(context('rider'));
    select('horse');
    expect(menu.get('attach')!.isVisible!(context('bag'))).toBe(false);
    expect(menu.get('attach')!.isVisible!(context('horse'))).toBe(false);
  });

  it('отказ у одного не мешает прикрепить остальных, а об откреплении сообщает', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fake = setup([attach]);
    for (const [index, id] of ['horse', 'a', 'b', 'c'].entries()) fake.add(id, index * 100);
    fake.select('a', 'b', 'c');
    const { set } = fake.api.moduleData;
    fake.api.moduleData.set = (target, ...rest) =>
      JSON.stringify(target).includes('"b"')
        ? Promise.reject(new Error('Нет связи'))
        : set(target, ...rest);
    await fake.menu.get('attach')!.onSelect(fake.context('horse'));
    const isLinked = (id: string) => fake.menu.get('detach')!.isVisible!(fake.context(id));
    expect(['a', 'b', 'c'].map(isLinked)).toEqual([true, false, true]);
    expect(fake.notices).toEqual(['Не удалось прикрепить: 1 из 3: Нет связи']);

    fake.api.storage.set = () => Promise.reject(new Error('Нет связи'));
    await fake.menu.get('detach')!.onSelect(fake.context('a'));
    expect(fake.notices.at(-1)).toBe('Не удалось открепить токен: Нет связи');
    vi.restoreAllMocks();
  });

  describe('стоящего на носителе возит VTTG', () => {
    async function seated() {
      const fake = setup([attach]);
      fake.add('horse', 100);
      fake.add('rider', 110, 10);
      fake.select('rider');
      await fake.menu.get('attach')!.onSelect(fake.context('horse'));
      return fake;
    }
    const names = (calls: Array<[string, ...unknown[]]>) => calls.map(([name]) => name);

    it('сам модуль его не двигает, «Открепить» ссаживает', async () => {
      const { calls, stored, walk, menu, context } = await seated();
      expect(calls).toEqual([['tokens.attach', 'scene', 'rider', 'horse']]);
      expect(stored.size).toBe(0);
      calls.length = 0;
      await walk('horse', 500);
      expect(calls).toEqual([]);
      expect(menu.get('detach')!.isVisible!(context('rider'))).toBe(true);
      await menu.get('detach')!.onSelect(context('rider'));
      expect(names(calls)).toEqual(['tokens.detach']);
      expect(menu.get('detach')!.isVisible!(context('rider'))).toBe(false);
    });

    it('на другом этаже — не на носителе', async () => {
      const fake = setup([attach]);
      fake.add('horse', 100);
      fake.add('rider', 100, 0, { floorId: 'attic' });
      fake.select('rider');
      await fake.menu.get('attach')!.onSelect(fake.context('horse'));
      expect(names(fake.calls)).not.toContain('tokens.attach');
    });

    it('кто ехал рядом и встал на носителя, прежнюю связь теряет', async () => {
      const fake = await linked();
      fake.moveToken('rider', { x: 100, y: 0 });
      await fake.menu.get('attach')!.onSelect(fake.context('horse'));
      expect(names(fake.calls)).toContain('tokens.attach');
      await fake.menu.get('detach')!.onSelect(fake.context('rider'));
      expect(fake.menu.get('detach')!.isVisible!(fake.context('rider'))).toBe(false);
    });

    it('с прежнего носителя ссаживает, прежде чем поставить в строй', async () => {
      const { add, walk, where, menu, context, calls } = await seated();
      add('cart', 300);
      calls.length = 0;
      await menu.get('attach')!.onSelect(context('cart'));
      expect(names(calls)).toContain('tokens.detach');
      await walk('cart', 400);
      expect(where('rider')).toEqual([210, 10]);
    });

    it('посадка средствами VTTG снимает прежнюю связь', async () => {
      const fake = setup([attach]);
      fake.add('cart', 100);
      fake.add('hero', 150);
      fake.select('hero');
      await fake.menu.get('attach')!.onSelect(fake.context('cart'));
      expect(fake.stored.has('attached:scene/hero')).toBe(true);
      // Посадили на месте: токен не сдвинулся, хука нет, обновилось только украшение.
      fake.moveToken('hero', { x: 150, y: 0, carriedBy: { tokenId: 'horse' } });
      await flushPromises();
      fake.moveToken('hero', { x: 1000, y: 0, carriedBy: null });
      await fake.walk('cart', 200);
      expect(fake.where('hero')).toEqual([1000, 0]);
    });

    it('угловой на большом корабле держит место в строю', async () => {
      const fake = setup([attach]);
      fake.add('ship', 100, 100);
      fake.add('sailor', 100, 100);
      fake.add('captain', 150, 150);
      const base = fake.decorations.get('attach-size')!;
      base.create({
        ...fake.contextOf('ship'),
        getSize: () => 200,
      });
      fake.select('sailor', 'captain');
      await fake.menu.get('attach')!.onSelect(fake.context('ship'));
      const seated = fake.calls.filter(([name]) => name === 'tokens.attach');
      expect(seated).toEqual([['tokens.attach', 'scene', 'captain', 'ship']]);
      expect(fake.stored.get('attached:scene/sailor')).toMatchObject({ carrierId: 'ship' });
    });

    it('«Открепить» снимает разрешение, даже если владелец стёр связь с токена', async () => {
      const fake = setup([attach]);
      fake.add('horse', 100);
      fake.add('hero', 150);
      fake.select('hero');
      await fake.menu.get('attach')!.onSelect(fake.context('horse'));
      const target = { kind: 'token', id: 'hero', sceneId: 'scene' } as const;
      await fake.api.moduleData.delete(target, 'attached');
      fake.moveToken('hero', { x: 150, y: 0, carriedBy: { tokenId: 'horse' } });
      await fake.menu.get('detach')!.onSelect(fake.context('hero'));
      await flushPromises();
      await fake.api.moduleData.set(target, 'attached', { carrierId: 'horse', dx: 700, dy: 0 });
      await fake.walk('horse', 300);
      expect(fake.where('hero')).toEqual([150, 0]);
    });

    it('круга не даёт и через посаженного', async () => {
      const { select, menu, context } = await seated();
      select('horse');
      expect(menu.get('attach')!.isVisible!(context('rider'))).toBe(false);
    });

    it('запоздавшая отмена прежней связи не снимает новую', async () => {
      const fake = await linked();
      fake.add('cart', 400);
      let startWriting!: () => void;
      let finishWriting!: () => void;
      const writing = new Promise<void>((resolve) => (startWriting = resolve));
      const finish = new Promise<void>((resolve) => (finishWriting = resolve));
      const realSet = fake.api.storage.set;
      fake.api.storage.set = async (key, value) => {
        if (key.startsWith('attached:revoked/')) {
          startWriting();
          await finish;
        }
        await realSet(key, value);
      };
      fake.moveToken('rider', { x: 150, y: 0, carriedBy: { tokenId: 'horse' } });
      await writing;
      const attachToCart = fake.menu.get('attach')!.onSelect(fake.context('cart'));
      finishWriting();
      await attachToCart;
      await fake.walk('cart', 500);
      expect(fake.where('rider')).toEqual([250, 0]);
    });

    it('не уезжает за прежним носителем, если отмена при посадке не записалась', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const fake = await linked();
        const realSet = fake.api.storage.set;
        fake.api.storage.set = () => Promise.reject(new Error('Нет связи'));
        fake.moveToken('rider', { x: 600, y: 0, carriedBy: { tokenId: 'cart' } });
        await flushPromises();
        expect(errors).toHaveBeenCalled();
        fake.moveToken('rider', { x: 1000, y: 0, carriedBy: null });
        await flushPromises();
        await fake.walk('horse', 300);
        expect(fake.where('rider')).toEqual([1000, 0]);

        await flushPromises();
        // Связь вернулась: отмена записывается со следующим обновлением.
        fake.api.storage.set = realSet;
        fake.moveToken('rider', { x: 1010, y: 0 });
        await flushPromises();
        expect([...fake.stored.keys()].some((key) => key.startsWith('attached:revoked/'))).toBe(
          true,
        );
      } finally {
        vi.restoreAllMocks();
      }
    });

    it('посадка во время другой записи тоже отменяет строй', async () => {
      const fake = await linked();
      const realSet = fake.api.moduleData.set;
      let finishWriting!: () => void;
      const finish = new Promise<void>((resolve) => (finishWriting = resolve));
      fake.api.moduleData.set = async (...args) => {
        await finish;
        return realSet(...args);
      };
      fake.moveToken('rider', { x: 160, y: 0 });
      const attaching = fake.menu.get('attach')!.onSelect(fake.context('horse'));
      await flushPromises();
      fake.moveToken('rider', { x: 600, y: 0, carriedBy: { tokenId: 'cart' } });
      finishWriting();
      await attaching;
      await flushPromises();
      fake.moveToken('rider', { x: 1000, y: 0, carriedBy: null });
      await fake.walk('horse', 300);
      expect(fake.where('rider')).toEqual([1000, 0]);
    });

    it.each(['cart', 'horse'])(
      'посадка до команды из очереди не отменяет связь с %s',
      async (to) => {
        const fake = await linked();
        fake.add('cart', 400);
        const realSet = fake.api.moduleData.set;
        let finishWriting!: () => void;
        const finish = new Promise<void>((resolve) => (finishWriting = resolve));
        fake.api.moduleData.set = async (...args) => {
          await finish;
          return realSet(...args);
        };
        fake.moveToken('rider', { x: 160, y: 0 });
        const first = fake.menu.get('attach')!.onSelect(fake.context('horse'));
        await flushPromises();
        const second = fake.menu.get('attach')!.onSelect(fake.context(to));
        fake.moveToken('rider', { x: 160, y: 0, carriedBy: { tokenId: 'wagon' } });
        finishWriting();
        await Promise.all([first, second]);
        await flushPromises();
        const [from] = fake.where(to) as [number, number];
        await fake.walk(to, from + 100);
        expect(fake.where('rider')).toEqual([260, 0]);
      },
    );

    it('сидящего прикрепляют в строй, пока мир загружается', async () => {
      const fake = createApi({}, { isGM: true });
      const realGetAll = fake.api.storage.getAll;
      let finishLoading!: () => void;
      const loading = new Promise<void>((resolve) => (finishLoading = resolve));
      fake.api.storage.getAll = async () => {
        await loading;
        return realGetAll();
      };
      const realDetach = fake.api.tokens.detach;
      let finishDetach!: () => void;
      const detaching = new Promise<void>((resolve) => (finishDetach = resolve));
      fake.api.tokens.detach = async (...args) => {
        await detaching;
        return realDetach(...args);
      };
      stops.push(attach.start(fake.api));
      const at = (tokenId: string) => ({ sceneId: 'scene', tokenId });
      fake.addToken(at('cart'), { x: 400, y: 0 });
      fake.addToken(at('rider'), { x: 150, y: 0, carriedBy: { tokenId: 'horse' } });
      fake.emit('token:selected', 'scene', ['rider']);
      const attaching = fake.menu.get('attach')!.onSelect(at('cart'));
      await flushPromises();
      finishLoading();
      await flushPromises();
      finishDetach();
      await attaching;
      await flushPromises();
      expect([...fake.stored.keys()]).toEqual(['attached:scene/rider']);
    });

    it('служебные записи о старых связях не копятся', async () => {
      const fake = await linked();
      const labels: string[] = [];
      const realSet = fake.api.moduleData.set;
      fake.api.moduleData.set = (target, key, value) => {
        if (key.startsWith('attached-retired-')) labels.push(key);
        return realSet(target, key, value);
      };
      const target = { kind: 'token', id: 'rider', sceneId: 'scene' } as const;
      for (let round = 0; round < 10; round += 1) {
        const { revision } = fake.api.moduleData.get(target, 'attached') as { revision: string };
        // Такую метку при посадке ставит клиент владельца.
        await fake.api.moduleData.set(target, `attached-retired-${revision}`, true);
        fake.moveToken('rider', { x: 150, y: 0, carriedBy: { tokenId: 'cart' } });
        await flushPromises();
        fake.moveToken('rider', { x: 150, y: 0, carriedBy: null });
        await fake.menu.get('attach')!.onSelect(fake.context('horse'));
        await flushPromises();
      }
      expect([...fake.stored.keys()]).toEqual(['attached:scene/rider']);
      expect(labels).toHaveLength(10);
      expect(labels.filter((key) => fake.api.moduleData.get(target, key) != null)).toEqual([]);
      await fake.walk('horse', 300);
      expect(fake.where('rider')).toEqual([350, 0]);
    });

    it('сверяет посадку, когда прикрепления прочитались со второго раза', async () => {
      vi.useFakeTimers();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const fake = createApi({}, { isGM: true });
        const target = { kind: 'token', id: 'hero', sceneId: 'scene' } as const;
        await fake.api.storage.set('attached:scene/hero', 'cart');
        await fake.api.moduleData.set(target, 'attached', { carrierId: 'cart', dx: 50, dy: 0 });
        const realGetAll = fake.api.storage.getAll;
        fake.api.storage.getAll = () => Promise.reject(new Error('Нет связи'));
        stops.push(attach.start(fake.api));
        fake.addToken({ sceneId: 'scene', tokenId: 'cart' }, { x: 100, y: 0 });
        fake.addToken(
          { sceneId: 'scene', tokenId: 'hero' },
          { x: 600, y: 0, carriedBy: { tokenId: 'horse' } },
        );
        await vi.advanceTimersByTimeAsync(0);
        fake.api.storage.getAll = realGetAll;
        fake.receive('attached:changed', null);
        await vi.advanceTimersByTimeAsync(1000);
        fake.moveToken('hero', { x: 1000, y: 0, carriedBy: null });
        fake.emit('token:moved', 'scene', 'cart', { x: 300, y: 0 }, { x: 100, y: 0 });
        fake.moveToken('cart', { x: 300, y: 0 });
        await vi.advanceTimersByTimeAsync(0);
        const hero = fake.api.scene.getCurrentScene()!.tokens.find(({ id }) => id === 'hero');
        expect(hero?.x).toBe(1000);
      } finally {
        vi.useRealTimers();
        vi.restoreAllMocks();
      }
    });

    it('при отказе хранилища возвращает прежнюю посадку', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const fake = await seated();
        fake.add('cart', 300);
        fake.api.storage.set = () => Promise.reject(new Error('Нет связи'));
        await fake.menu.get('attach')!.onSelect(fake.context('cart'));
        const rider = fake.api.scene.getCurrentScene()!.tokens.find(({ id }) => id === 'rider');
        expect(rider?.carriedBy?.tokenId).toBe('horse');
        expect(fake.notices.at(-1)).toBe('Не удалось прикрепить: 1 из 1: Нет связи');
      } finally {
        vi.restoreAllMocks();
      }
    });

    it('игрок отменяет прежний строй при посадке и спешивании без мастера', async () => {
      const gm = createApi({}, { isGM: true });
      const player = setup([attach], false);
      const rider = { sceneId: 'scene', tokenId: 'hero' };
      const cart = { sceneId: 'scene', tokenId: 'cart' };
      const target = { kind: 'token', id: 'hero', sceneId: 'scene' } as const;
      gm.entities.push({ id: 'mine', ownerIds: [USER_ID] });
      player.entities.push({ id: 'mine', ownerIds: [USER_ID] });
      player.api.moduleData = gm.api.moduleData;
      const stop = attach.start(gm.api);
      gm.addToken(cart, { x: 100, y: 0 });
      gm.addToken(rider, { x: 150, y: 0, actorId: 'mine' });
      gm.emit('token:selected', 'scene', ['hero']);
      await gm.menu.get('attach')!.onSelect(cart);
      expect(gm.api.moduleData.get(target, 'attached')).toMatchObject({ carrierId: 'cart' });
      stop();

      player.add('hero', 150, 0, { actorId: 'mine' });
      player.moveToken('hero', { x: 150, y: 0, carriedBy: { tokenId: 'horse' } });
      player.moveToken('hero', { x: 900, y: 0, carriedBy: null });
      await flushPromises();
      gm.moveToken('hero', { x: 900, y: 0, carriedBy: null });
      stops.push(attach.start(gm.api));
      await flushPromises();
      gm.emit('token:moved', 'scene', 'cart', { x: 300, y: 0 }, { x: 100, y: 0 });
      gm.moveToken('cart', { x: 300, y: 0 });
      await flushPromises();
      expect(gm.api.scene.getCurrentScene()!.tokens.find(({ id }) => id === 'hero')?.x).toBe(900);
    });

    it('об отказе VTTG сообщает его словами', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const fake = setup([attach]);
      fake.add('horse', 100);
      fake.add('rider', 100);
      fake.select('rider');
      fake.api.tokens.attach = async () => ({ ok: false, reason: 'Свободных мест нет' });
      await fake.menu.get('attach')!.onSelect(fake.context('horse'));
      expect(fake.notices).toEqual(['Не удалось прикрепить: 1 из 1: Свободных мест нет']);
      expect(fake.stored.size).toBe(0);
      vi.restoreAllMocks();
    });
  });
});

describe('игрок сажает свои токены', () => {
  function own() {
    const fake = setup([attach], false);
    fake.entities.push(
      { id: 'mine', ownerIds: [USER_ID] },
      { id: 'foe', ownerIds: [] },
      { id: 'friend', ownerIds: ['friend'] },
    );
    fake.add('horse', 100, 0, { actorId: 'mine' });
    fake.add('hero', 150, 0, { actorId: 'mine' });
    fake.add('pet', 50, 0, { actorId: 'mine' });
    fake.add('troll', 200, 0, { actorId: 'foe' });
    fake.add('ally', 250, 0, { actorId: 'friend' });
    const isVisible = (id: string) => fake.menu.get('seat')!.isVisible!(fake.context(id));
    return { ...fake, isVisible };
  }

  it('всех выделенных сразу, но только своих', async () => {
    const { select, menu, context, calls, isVisible } = own();
    expect([...menu.keys()]).toEqual(['seat']);
    select('hero', 'pet', 'troll', 'ally', 'horse');
    expect(isVisible('horse')).toBe(true);
    await menu.get('seat')!.onSelect(context('horse'));
    expect(calls).toEqual([
      ['tokens.attach', 'scene', 'hero', 'horse'],
      ['tokens.attach', 'scene', 'pet', 'horse'],
    ]);
    // Оба уже едут, а посадить лошадь на всадника — круг.
    expect(isVisible('horse')).toBe(false);
    select('horse');
    expect(isVisible('hero')).toBe(false);
  });

  it('на чужой токен и с чужим выделением пункта нет', () => {
    const { select, isVisible } = own();
    expect(isVisible('horse')).toBe(false);
    select('hero');
    expect([isVisible('troll'), isVisible('ally'), isVisible('hero')]).toEqual([
      false,
      false,
      false,
    ]);
    select('troll');
    expect(isVisible('horse')).toBe(false);
  });

  it('узнаёт причину отказа', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { api, select, menu, context, notices } = own();
    api.tokens.attach = async (_scene, id) =>
      id === 'pet' ? { ok: false, reason: 'Фишки стоят не вплотную' } : { ok: true };
    select('hero', 'pet');
    await menu.get('seat')!.onSelect(context('horse'));
    expect(notices).toEqual(['Не удалось посадить: 1 из 2: Фишки стоят не вплотную']);
    vi.restoreAllMocks();
  });

  it('у мастера пункта нет', () => {
    expect(setup([attach]).menu.has('seat')).toBe(false);
  });
});
