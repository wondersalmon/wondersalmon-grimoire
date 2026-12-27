import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HIGHLIGHT_DURATION, randomPick } from '../src/random-pick';
import { createApi } from './fakeApi';

describe('случайный выбор', () => {
  let stop = () => {};
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function setup(options = {}) {
    const fake = createApi({}, options);
    stop = randomPick.start(fake.api);
    const rings = ['a', 'b', 'c'].map((id) => {
      fake.entities.push({ id, name: `Гоблин ${id}` });
      return fake.addToken({ sceneId: 'scene', tokenId: id }, { x: 0, y: 0, actorId: id }).drawn[0];
    });
    const ringed = () => rings.map((ring) => ring!.strokes);
    const pick = (random: number) => {
      vi.spyOn(Math, 'random').mockReturnValue(random);
      void fake.menu.get('random-pick')!.onSelect({ sceneId: 'scene', tokenId: 'a' });
    };
    return { ...fake, rings, ringed, pick };
  }

  it('выбирает одну из выделенных и ненадолго обводит её', () => {
    const { emit, pick, ringed, notices } = setup();
    emit('token:selected', 'scene', ['a', 'c']);
    pick(0.99);
    expect(ringed()).toEqual([0, 0, 1]);
    expect(notices[0]).toContain('Гоблин c');
    pick(0);
    expect(ringed()).toEqual([1, 0, 0]);
    vi.advanceTimersByTime(HIGHLIGHT_DURATION);
    expect(ringed()).toEqual([0, 0, 0]);
  });

  it('работает и после смены сцены, которая уничтожила прежние кольца', () => {
    const { emit, pick, rings, addToken, notices } = setup();
    emit('token:selected', 'scene', ['a', 'c']);
    pick(0);
    rings.forEach((ring) => ring!.destroy());
    expect(() => vi.advanceTimersByTime(HIGHLIGHT_DURATION)).not.toThrow();

    const back = addToken({ sceneId: 'scene', tokenId: 'a' }, { x: 0, y: 0, actorId: 'a' })
      .drawn[0]!;
    pick(0);
    expect(back.strokes).toBe(1);
    expect(notices.at(-1)).toContain('Гоблин a');
  });

  it('пункт виден на одной из нескольких выделенных', () => {
    const { emit, menu } = setup();
    const isVisible = (tokenId: string) =>
      menu.get('random-pick')!.isVisible!({ sceneId: 'scene', tokenId });
    emit('token:selected', 'scene', ['a']);
    expect(isVisible('a')).toBe(false);
    emit('token:selected', 'scene', ['a', 'b']);
    expect([isVisible('a'), isVisible('c')]).toEqual([true, false]);
  });

  it('у игрока ничего нет', () => {
    const fake = createApi({}, { isGM: false });
    stop = randomPick.start(fake.api);
    expect([fake.menu.size, fake.decorations.size]).toEqual([0, 0]);
  });
});
