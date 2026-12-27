import { afterEach, describe, expect, it, vi } from 'vitest';

import { type Feature, isFeatureEnabled, runFeatures } from '../src/shared/featureRunner';
import { createApi } from './fakeApi';

function createFeature(key: string) {
  const stop = vi.fn();
  return { key, stop, start: vi.fn(() => stop) };
}

const GROUP = 'group';
const asGroup = (features: Feature[]) => [{ key: GROUP, features }];

afterEach(() => vi.restoreAllMocks());

describe('runFeatures', () => {
  it('запускает только включённые функции', () => {
    const on = createFeature('on');
    const off = createFeature('off');
    const hidden = createFeature('hidden');
    runFeatures(createApi({ on: true, off: false }).api, asGroup([on, off, hidden]));

    expect(on.start).toHaveBeenCalledOnce();
    expect(off.start).not.toHaveBeenCalled();
    expect(hidden.start).not.toHaveBeenCalled();
  });

  it('следует за сменой настройки и не запускает функцию дважды', () => {
    const feature = createFeature('bars');
    const { api, change } = createApi({ bars: false });
    runFeatures(api, asGroup([feature]));

    change('bars', true);
    change('bars', true);
    expect(feature.start).toHaveBeenCalledOnce();

    change('bars', false);
    change('bars', false);
    expect(feature.stop).toHaveBeenCalledOnce();
  });

  it('общий переключатель гасит весь подраздел и возвращает только включённые функции', () => {
    const on = createFeature('on');
    const off = createFeature('off');
    const later = createFeature('later');
    const { api, change } = createApi({ [GROUP]: true, on: true, off: false, later: false });
    runFeatures(api, asGroup([on, off, later]));

    change(GROUP, false);
    expect(on.stop).toHaveBeenCalledOnce();

    // Пока подраздел выключен, функция только запоминает своё состояние.
    change('later', true);
    expect(later.start).not.toHaveBeenCalled();

    change(GROUP, true);
    expect(on.start).toHaveBeenCalledTimes(2);
    expect(later.start).toHaveBeenCalledOnce();
    expect(off.start).not.toHaveBeenCalled();
  });

  it('при выключенном подразделе ничего не запускает', () => {
    const feature = createFeature('on');
    runFeatures(createApi({ [GROUP]: false, on: true }).api, asGroup([feature]));

    expect(feature.start).not.toHaveBeenCalled();
  });

  it('переключатель подраздела не трогает функции другого', () => {
    const [chat, scene] = [createFeature('title'), createFeature('blood')];
    const { api, change } = createApi({ title: true, blood: true });
    runFeatures(api, [
      { key: 'group-chat', features: [chat] },
      { key: 'group-scene', features: [scene] },
    ]);

    change('group-chat', false);
    expect(chat.stop).toHaveBeenCalledOnce();
    expect(scene.stop).not.toHaveBeenCalled();
  });

  it('функция включена, только если включены и она, и её подраздел', () => {
    const check = (settings: Record<string, boolean>) =>
      isFeatureEnabled(createApi(settings).api, GROUP, 'on');
    expect(check({ on: true })).toBe(true);
    expect(check({ on: true, [GROUP]: false })).toBe(false);
    expect(check({ on: false, [GROUP]: true })).toBe(false);
  });

  it('сбой одной функции не мешает остальным', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = {
      key: 'broken',
      start: () => {
        throw new Error('сбой');
      },
    };
    const healthy = createFeature('healthy');
    runFeatures(createApi({ broken: true, healthy: true }).api, asGroup([broken, healthy]));

    expect(healthy.start).toHaveBeenCalledOnce();
    expect(console.error).toHaveBeenCalledOnce();
  });

  it('сбой настроек одной функции не мешает остальным', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const [first, broken, last] = ['first', 'broken', 'last'].map(createFeature) as [
      ReturnType<typeof createFeature>,
      ReturnType<typeof createFeature>,
      ReturnType<typeof createFeature>,
    ];
    const { api, dispose } = createApi({ first: true, last: true });
    const get = api.settings.get;
    api.settings.get = (key) => {
      if (key === 'broken') throw new Error('сбой');
      return get(key);
    };
    runFeatures(api, asGroup([first, broken, last]));

    expect(last.start).toHaveBeenCalledOnce();
    dispose();
    expect(first.stop).toHaveBeenCalledOnce();
  });

  it('после выгрузки смена настройки ничего не запускает', () => {
    const feature = createFeature('bars');
    const { api, change, dispose } = createApi({ bars: false });
    runFeatures(api, asGroup([feature]));

    dispose();
    change('bars', true);
    expect(feature.start).not.toHaveBeenCalled();
  });

  it('выключает всё при выгрузке модуля, даже если одна функция падает', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const first = createFeature('first');
    first.stop.mockImplementation(() => {
      throw new Error('сбой');
    });
    const second = createFeature('second');
    const { api, dispose } = createApi({ first: true, second: true });
    runFeatures(api, asGroup([first, second]));

    dispose();
    expect(first.stop).toHaveBeenCalledOnce();
    expect(second.stop).toHaveBeenCalledOnce();
  });
});
