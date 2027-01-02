import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { coalesce } from '../src/shared/coalesce';
import { forgetMasters, joinMasters, watchMasters } from '../src/shared/masters';
import type { SettingValue } from '../src/shared/vttg';
import { createApi, USER_ID } from './fakeApi';

describe('частые вызовы', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('первый идёт сразу, остальные — одним после него и паузы', async () => {
    const answers: Array<() => void> = [];
    const task = vi.fn(() => new Promise<void>((resolve) => answers.push(resolve)));
    let stop = () => {};
    const run = coalesce(task, 100, (cleanup) => (stop = cleanup));
    for (let index = 0; index < 20; index += 1) run();
    expect(task).toHaveBeenCalledTimes(1);
    // Пауза прошла, а ответа ещё нет: второй ждёт.
    await vi.advanceTimersByTimeAsync(500);
    expect(task).toHaveBeenCalledTimes(1);
    answers[0]!();
    await vi.advanceTimersByTimeAsync(0);
    expect(task).toHaveBeenCalledTimes(2);

    run();
    stop();
    answers[1]!();
    await vi.advanceTimersByTimeAsync(500);
    expect(task).toHaveBeenCalledTimes(2);
  });
});

describe('список мастеров', () => {
  it('мастер вписывает себя, а затёртый другим — ещё раз', () => {
    const settings: Record<string, SettingValue> = { masters: '["other"]' };
    const { api, change, dispose } = createApi(settings);
    joinMasters(api);
    expect(settings.masters).toBe(`["other","${USER_ID}"]`);
    change('masters', '["third"]');
    expect(settings.masters).toBe(`["third","${USER_ID}"]`);
    dispose();
  });

  it('забывает прежних, а другие действующие мастера вписывают себя снова', async () => {
    const settings: Record<string, SettingValue> = { masters: '["former","other"]' };
    const { api, change, dispose } = createApi(settings);
    joinMasters(api);
    await forgetMasters(api);
    expect(settings.masters).toBe(`["${USER_ID}"]`);
    // Кнопку нажал другой мастер.
    change('masters', '["other"]');
    expect(settings.masters).toBe(`["other","${USER_ID}"]`);
    dispose();
  });

  it('помещается в настройку', () => {
    const ids = Array.from({ length: 12 }, () => crypto.randomUUID());
    const settings: Record<string, SettingValue> = { masters: JSON.stringify(ids) };
    joinMasters(createApi(settings).api);
    expect((settings.masters as string).length).toBeLessThanOrEqual(500);
    expect(JSON.parse(settings.masters as string)).toEqual([...ids.slice(1), USER_ID]);
  });

  it('игрок себя не вписывает, испорченному списку никто не верит', () => {
    const settings: Record<string, SettingValue> = { masters: '{"0":"bard"}' };
    const { api, calls } = createApi(settings, { isGM: false });
    joinMasters(api);
    expect(calls).toEqual([]);
    const isMaster = watchMasters(api, () => {});
    expect(['bard', USER_ID, undefined].map(isMaster)).toEqual([false, false, false]);
  });
});
