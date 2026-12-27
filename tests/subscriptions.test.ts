// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { listGroups } from '../src/sections';
import type { Feature } from '../src/shared/featureRunner';
import { rememberSelection, trackSelection } from '../src/shared/selection';
import { createApi } from './fakeApi';

const features: Feature[] = listGroups().flatMap(({ entries }) =>
  entries.map(({ feature }) => feature),
);

afterEach(() => vi.restoreAllMocks());

/** Запускает функцию так, что подписка с этим номером не удаётся. */
function startWithFailure(feature: Feature, failAt: number) {
  const fake = createApi();
  const { on } = fake.api.hooks;
  let count = 0;
  fake.api.hooks.on = ((...args: Parameters<typeof on>) => {
    count += 1;
    if (count === failAt) throw new Error('Нет связи');
    return on(...args);
  }) as typeof on;
  let stop: unknown;
  let isFailed = false;
  try {
    stop = feature.start(fake.api);
  } catch {
    isFailed = true;
  }
  return { ...fake, isFailed, stop: stop as (() => void) | undefined };
}

describe('подписки на события', () => {
  it.each(features.map((feature) => [feature.key, feature] as const))(
    '%s: сбой любой из них не оставляет остальных',
    (_, feature) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      for (let failAt = 1; ; failAt += 1) {
        const { hooks, isFailed, stop } = startWithFailure(feature, failAt);
        if (!isFailed) stop?.();
        expect(hooks.size, `подписка ${failAt}`).toBe(0);
        if (!isFailed) break;
      }
    },
  );
});

describe('выделение', () => {
  it('функция, включённая позже, знает, что выделено', () => {
    const { api, addToken, emit, hooks } = createApi();
    addToken({ sceneId: 'scene', tokenId: 'a' });
    const forget = rememberSelection(api);
    emit('token:selected', 'scene', ['a']);
    const selection = trackSelection(api);
    expect(selection.getTokens().map(({ id }) => id)).toEqual(['a']);
    selection.stop();
    expect(hooks.size).toBe(1);
    forget();
    expect(hooks.size).toBe(0);
  });
});
