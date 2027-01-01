// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import { bossBar } from '../src/boss-bar';
import { provideSettings } from '../src/settings/opener';
import { GRACE_PERIOD } from '../src/shared/healthProbe';
import type { TokenDisplayProps } from '../src/shared/vttg';
import { describeHealth } from '../src/boss-bar/health';
import { createApi } from './fakeApi';

const token = { sceneId: 'scene', tokenId: 'dragon' };

const display = (patch: Partial<TokenDisplayProps> = {}): TokenDisplayProps => ({
  tokenId: token.tokenId,
  entity: { name: 'Аурикс' },
  resources: [],
  primaryResource: { key: 'hp', label: 'Хиты', current: 50, max: 200 },
  mode: 'bar',
  stateLabel: 'Ранен',
  isGM: true,
  canControl: true,
  ...patch,
});

let cleanup = () => {};
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function hideHealth(probe: { unmount(): void }) {
  vi.useFakeTimers();
  probe.unmount();
  vi.advanceTimersByTime(GRACE_PERIOD);
  await nextTick();
}

function setup(isGM = true) {
  const fake = createApi({}, { isGM });
  const stop = bossBar.start(fake.api);
  const overlay = mount(fake.slots.get('scene:overlay')!);
  const probe = mount(fake.displays.get('boss-health')!, {
    props: isGM ? display() : display({ entity: null, isGM: false, canControl: false }),
  });
  cleanup = () => {
    overlay.unmount();
    probe.unmount();
    stop();
  };
  fake.addToken(token);
  const select = async (id: string) => {
    await fake.menu.get(id)!.onSelect(token);
    await nextTick();
  };
  return { ...fake, stop, overlay, probe, select };
}

describe('босс-бар', () => {
  it('полоса называет точное число только тем, кто его видит', () => {
    const reading = (current: number, patch = {}) => ({
      mode: 'bar' as const,
      stateLabel: '',
      resource: { current, max: 200, temp: 0 },
      canSeeNumbers: false,
      ...patch,
    });
    const say = (current: number, patch = {}) => describeHealth(reading(current, patch) as never);
    expect(say(63, { canSeeNumbers: true })).toEqual({
      'aria-valuenow': 32,
      'aria-valuetext': '63 из 200',
    });
    expect(say(63)).toEqual({ 'aria-valuenow': 25, 'aria-valuetext': 'тяжело ранен' });
    expect(say(63, { stateLabel: 'Ранен' })['aria-valuetext']).toBe('Ранен');
    const words = [200, 150, 40, 0].map((current) => say(current)['aria-valuetext']);
    expect(words).toEqual(['невредим', 'ранен', 'при смерти', 'повержен']);
  });

  it('берёт здоровье, даже если главный ресурс другой', async () => {
    const { overlay, probe, select } = setup();
    await select('boss-show');
    const health = { key: 'hp', label: 'Хиты', current: 30, max: 40, health: true };
    await probe.setProps({ resources: [health] });
    await nextTick();
    expect(overlay.text()).toContain('30');
    expect(overlay.text()).not.toContain('200');
  });

  it('уборка старого украшения не снимает отметку нового', async () => {
    const { overlay, select, decorations } = setup();
    await select('boss-show');
    const { create, update } = decorations.get('boss-mark')!;
    const context = { ...token } as Parameters<typeof create>[0];
    const removeOld = create(context) as () => void;
    const removeNew = create({ ...context }) as () => void;
    // VTTG может обновить и старое украшение.
    update!(context);
    removeOld();
    await nextTick();
    expect(overlay.text()).toContain('200');
    removeNew();
    await nextTick();
    expect(overlay.text()).not.toContain('200');
  });

  it('о неудаче сообщает', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { api, select, notices } = setup();
    api.moduleData.set = () => Promise.reject(new Error('Нет связи'));
    await select('boss-show');
    expect(notices).toEqual(['Не удалось показать босс-бар: Нет связи']);
    vi.restoreAllMocks();
  });

  it('появляется и исчезает по пункту меню', async () => {
    const { overlay, menu, select } = setup();
    expect(overlay.find('.qol-boss').exists()).toBe(false);
    expect(menu.get('boss-hide')!.isVisible!(token)).toBe(false);

    await select('boss-show');
    expect(overlay.text()).toContain('50 / 200');
    expect(overlay.get('.qol-fill').attributes('style')).toContain('25%');
    expect(menu.get('boss-show')!.isVisible!(token)).toBe(false);

    await select('boss-hide');
    expect(overlay.find('.qol-boss').exists()).toBe(false);
  });

  it('шестерёнка открывает настройки босс-бара, игроку её не видно', async () => {
    const opened: Array<string | undefined> = [];
    const withdraw = provideSettings((key) => void opened.push(key));
    const { overlay, select } = setup();
    await select('boss-show');
    await overlay.get('[aria-label="Настроить вид босс-бара"]').trigger('click');
    expect(opened).toEqual(['boss-bar']);
    withdraw();
    cleanup();

    const guest = setup(false);
    await guest.select('boss-show');
    expect(guest.overlay.find('.qol-boss').exists()).toBe(true);
    expect(guest.overlay.find('.qol-boss__gear').exists()).toBe(false);
  });

  it('меняет оформление сразу', async () => {
    const { overlay, change, select } = setup();
    await select('boss-show');
    const before = overlay.get('.qol-fill').attributes('style');
    change('boss-bar-size', 'large');
    change('boss-bar-frame', 'bare');
    change('boss-bar-color', 'green');
    await nextTick();
    expect(overlay.get('.qol-boss').classes()).toEqual(
      expect.arrayContaining(['qol-boss--large', 'qol-boss--bare']),
    );
    expect(overlay.get('.qol-fill').attributes('style')).toMatch(/#4ade80|74, 222, 128/);

    change('boss-bar-color', 'token');
    await nextTick();
    expect(overlay.get('.qol-fill').attributes('style')).toBe(before);
  });

  it('следует за здоровьем токена', async () => {
    const { overlay, probe, select } = setup();
    await select('boss-show');
    await probe.setProps(
      display({ primaryResource: { key: 'hp', label: 'Хиты', current: 20, max: 200, temp: 5 } }),
    );
    expect(overlay.text()).toContain('20 / 200');
    expect(overlay.text()).toContain('+5');
  });

  it('игрок видит полосу без чисел', async () => {
    const { overlay, select } = setup(false);
    await select('boss-show');
    expect(overlay.get('.qol-fill').attributes('style')).toContain('25%');
    expect(overlay.text()).toBe('Босс');
    expect(overlay.findAll('button')).toHaveLength(0);
  });

  it('в режиме слова игрок не видит ни чисел, ни полосы', async () => {
    const { overlay, probe, select } = setup(false);
    await probe.setProps({ mode: 'text' });
    await select('boss-show');
    expect(overlay.text()).toContain('Ранен');
    expect(overlay.html()).not.toMatch(/25%|50|200/);
  });

  it('игрок не видит босса, когда здоровье его токена не показано', async () => {
    const { overlay, probe, select } = setup(false);
    await select('boss-show');
    await hideHealth(probe);
    expect(overlay.find('.qol-boss').exists()).toBe(false);
  });

  it('не мигает у игрока, пока босс едет', async () => {
    const { overlay, probe, displays, select } = setup(false);
    await select('boss-show');
    vi.useFakeTimers();
    probe.unmount();
    await nextTick();
    expect(overlay.find('.qol-boss').exists()).toBe(true);

    vi.advanceTimersByTime(GRACE_PERIOD - 1);
    const next = mount(displays.get('boss-health')!, { props: display({ isGM: false }) });
    vi.advanceTimersByTime(GRACE_PERIOD);
    await nextTick();
    expect(overlay.find('.qol-boss').exists()).toBe(true);
    next.unmount();
  });

  it('игрок не видит босса, у которого система не отдаёт здоровье', async () => {
    const { overlay, probe, select } = setup(false);
    await probe.setProps({ primaryResource: null });
    await select('boss-show');
    expect(overlay.find('.qol-boss').exists()).toBe(false);
  });

  it('мастеру объясняет, почему здоровья не видно', async () => {
    const { overlay, probe, select } = setup();
    await select('boss-show');
    await hideHealth(probe);
    expect(overlay.text()).toContain('Здоровья не видно');
  });

  it('имя открывается игрокам, только когда мастер его подтвердил', async () => {
    const { api, overlay, select } = setup();
    const target = { kind: 'token', id: token.tokenId, sceneId: token.sceneId } as const;
    await select('boss-show');
    const since = expect.any(Number);
    expect(api.moduleData.get(target, 'boss')).toEqual({ name: '', since });
    expect(overlay.text()).toContain('игроки видят «Босс»');

    await overlay.get('.qol-boss__name').trigger('click');
    expect(overlay.text()).toContain('Enter — показать игрокам, Esc — отменить');
    await overlay.get('input').trigger('blur');
    expect(api.moduleData.get(target, 'boss')).toEqual({ name: '', since });

    await overlay.get('.qol-boss__name').trigger('click');
    expect((overlay.get('input').element as HTMLInputElement).value).toBe('Аурикс');
    await overlay.get('input').trigger('keydown', { key: 'Enter' });
    expect(api.moduleData.get(target, 'boss')).toEqual({ name: 'Аурикс', since });
  });

  it.each(['Enter', 'Escape'])('после %s фокус возвращается на имя', async (key) => {
    const { overlay, select } = setup();
    document.body.append(overlay.element.parentElement ?? overlay.element);
    await select('boss-show');
    await overlay.get('.qol-boss__name').trigger('click');
    expect(document.activeElement).toBe(overlay.get('input').element);
    await overlay.get('input').trigger('keydown', { key });
    await nextTick();
    expect(document.activeElement).toBe(overlay.get('.qol-boss__name').element);
  });

  it('чужой ресурс не выдаёт за здоровье', async () => {
    const { overlay, probe, select } = setup();
    const label = () => overlay.get('[role="meter"]').attributes('aria-label');
    await select('boss-show');
    expect(label()).toBe('Хиты');
    expect(overlay.text()).toContain('Система не отметила здоровье');
    const hits = { key: 'hp', label: 'Хиты', current: 50, max: 200, health: true };
    await probe.setProps({ resources: [hits], primaryResource: hits });
    expect(label()).toBe('Здоровье');
    expect(overlay.text()).not.toContain('Система не отметила здоровье');
  });

  it('показывает мастеру отказ сервера', async () => {
    const { api, overlay, select } = setup();
    await select('boss-show');
    api.moduleData.delete = async () => {
      throw new Error('Нет связи');
    };
    await overlay.get('[title="Убрать босс-бар"]').trigger('click');
    await vi.waitFor(() => expect(overlay.get('[role=alert]').text()).toContain('Нет связи'));
    await overlay.get('[aria-label="Закрыть сообщение"]').trigger('click');
    expect(overlay.find('[role=alert]').exists()).toBe(false);
  });

  it('виден только на своей сцене', async () => {
    const { overlay, openScene, select } = setup();
    await select('boss-show');
    for (const [sceneId, isVisible] of [
      [null, false],
      ['scene', true],
      ['other', false],
    ] as const) {
      openScene(sceneId);
      await nextTick();
      expect(overlay.find('.qol-boss').exists()).toBe(isVisible);
    }
  });

  it('держит порядок, в котором боссов отметили', async () => {
    const { api, addToken, overlay } = setup();
    const mark = (id: string, name: string, since?: number) =>
      api.moduleData.set({ kind: 'token', id, sceneId: 'scene' }, 'boss', { name, since });
    const names = () => overlay.findAll('.qol-boss__text').map((it) => it.text());

    await mark('zombie', 'Первый', 1);
    await mark('dragon', 'Второй', 2);
    await mark('archer', 'Старая отметка');
    for (const tokenId of ['archer', 'zombie']) addToken({ sceneId: 'scene', tokenId });
    await nextTick();
    expect(names()).toEqual(['Старая отметка', 'Первый', 'Второй']);

    await overlay.findAll('.qol-boss__name')[1]!.trigger('click');
    await overlay.get('input').setValue('Новое имя');
    await overlay.get('input').trigger('keydown', { key: 'Enter' });
    await nextTick();
    expect(names()).toEqual(['Старая отметка', 'Новое имя', 'Второй']);
  });

  it('пропадает вместе с токеном', async () => {
    const { overlay, removeToken, select } = setup();
    await select('boss-show');
    removeToken(token.tokenId);
    await nextTick();
    expect(overlay.find('.qol-boss').exists()).toBe(false);
  });

  it('при выключении снимает всё, что зарегистрировал', () => {
    const { stop, slots, displays, decorations, menu, subscriptions } = setup();
    stop();
    expect(subscriptions()).toBe(0);
    expect([slots.size, displays.size, decorations.size, menu.size]).toEqual([0, 0, 0, 0]);
  });

  it('при сбое одной уборки выполняет остальные', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { api, stop, slots, displays, decorations } = setup();
    api.contextMenu.unregister = () => {
      throw new Error('сбой');
    };
    stop();
    expect([slots.size, displays.size, decorations.size]).toEqual([0, 0, 0]);
    expect(consoleError).toHaveBeenCalledTimes(2);
    consoleError.mockRestore();
  });

  it('при сбое запуска не оставляет следов', () => {
    const { api, slots, displays, decorations, menu } = createApi();
    api.contextMenu.register = () => {
      throw new Error('Access denied');
    };
    expect(() => bossBar.start(api)).toThrow('Access denied');
    expect([slots.size, displays.size, decorations.size, menu.size]).toEqual([0, 0, 0, 0]);
  });
});
