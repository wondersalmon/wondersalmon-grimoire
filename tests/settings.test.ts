// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';

import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { listEntries, sections } from '../src/sections';
import { showSettings } from '../src/settings';
import { openSettings } from '../src/settings/opener';
import type { SettingDefinition, SettingValue } from '../src/shared/vttg';
import { createApi, USER_ID } from './fakeApi';

const { settings: declared } = JSON.parse(readFileSync('module.json', 'utf8')) as {
  settings: Array<SettingDefinition & { default: SettingValue }>;
};

const stops: Array<() => void> = [];
let form: VueWrapper;
afterEach(() => {
  form?.unmount();
  stops.splice(0).forEach((stop) => stop());
  vi.restoreAllMocks();
});

async function open(changed: Record<string, SettingValue> = {}, tokenCount = 0) {
  const settings = {
    ...Object.fromEntries(declared.map((it) => [it.key, it.default])),
    ...changed,
  };
  const fake = createApi(settings);
  for (let i = 0; i < tokenCount; i++) fake.addToken({ sceneId: 'scene', tokenId: `token-${i}` });
  const subscribe = vi.spyOn(fake.api.settings, 'onChange');
  fake.definitions.push(...declared);
  stops.push(showSettings(fake.api, sections));
  await mount(fake.slots.get('settings:sections')!).get('button').trigger('click');
  const { component, props } = fake.modals.get('modal')!;
  form = mount(component, { props });

  const find = <T extends HTMLElement>(selector: string) => form.get<T>(selector);
  return {
    ...fake,
    subscribe,
    settings,
    toggle: (label: string) => find<HTMLInputElement>(`input[aria-label="${label}"]`),
    press: (label: string) => find(`button[aria-label="${label}"]`).trigger('click'),
    tabs: () => form.findAll('[role="tab"]').map((it) => it.text().replace(/\s+/g, ' ')),
    counts: () => form.findAll('.qol-group small').map((it) => it.text()),
    refuse() {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      fake.api.settings.set = async () => {
        throw new Error('Нет связи');
      };
    },
  };
}

describe('окно «Гримуар мастера»', () => {
  it.each([50, 100])('в мире с %i токенами слушает только показанные настройки', async (size) => {
    const { subscribe, change, toggle, press } = await open({}, size);
    const shown = declared.filter(({ label }) => !label.startsWith('Служебная'));
    const keys = shown.map(({ key }) => key);
    expect(subscribe).toHaveBeenCalledTimes(keys.length);
    expect(subscribe.mock.calls.map(([key]) => key).sort()).toEqual(keys.sort());

    change('title', false);
    change('title-size', 'large');
    await flushPromises();
    expect(toggle('Титр').element.checked).toBe(false);
    change('title', true);
    await flushPromises();
    await press('Настроить: Титр');
    expect(form.findAll<HTMLSelectElement>('select')[1]!.element.value).toBe('large');
    change('group-everyone', false);
    await flushPromises();
    expect(form.find('input[aria-label="Титр"]').exists()).toBe(false);
  });

  it('показывает разделы вкладками, а в них все функции по группам', async () => {
    const { tabs, counts } = await open();
    expect(tabs()).toEqual(['Бытовая магия', 'Боевая магия']);
    expect(counts()).toEqual(['3 из 3', '2 из 2', '3 из 3']);
    for (const [index, section] of sections.entries()) {
      await form.findAll('[role="tab"]')[index]!.trigger('click');
      const titles = section.groups.map(({ title }) => title);
      expect(form.findAll('.qol-group__title').map((it) => it.text())).toEqual(titles);
      expect(form.findAll('.qol-feature')).toHaveLength(listEntries(section).length);
    }
    expect(form.text()).not.toContain('Служебная');
  });

  it('стрелкой переходит на соседнюю вкладку', async () => {
    await open();
    await form.get('[role="tab"]').trigger('keydown', { key: 'ArrowRight' });
    expect(form.get('[aria-selected="true"]').text()).toContain('Боевая магия');
    await form.get('[aria-selected="true"]').trigger('keydown', { key: 'ArrowRight' });
    expect(form.get('[aria-selected="true"]').text()).toContain('Бытовая магия');
  });

  it('сохраняет переключатель и возвращает прежнее значение при отказе', async () => {
    const { toggle, settings, notices, refuse, counts } = await open();
    await toggle('Титр').setValue(false);
    await flushPromises();
    expect(settings.title).toBe(false);
    expect(counts()[0]).toBe('2 из 3');

    refuse();
    await toggle('Титр').setValue(true);
    await flushPromises();
    expect(toggle('Титр').element.checked).toBe(false);
    expect(notices.at(-1)).toContain('Настройка не сохранилась');
  });

  it('выключенный подраздел сворачивается, но помнит состояние функций', async () => {
    const { toggle, refuse, counts, settings } = await open({ poll: false });
    const isShown = (label: string) => form.find(`input[aria-label="${label}"]`).exists();
    const group = toggle('Подраздел «Всем за столом»');
    // Щелчок по названию подраздел не выключает.
    form.get<HTMLElement>('.qol-group__title').element.click();
    await flushPromises();
    expect(group.element.checked).toBe(true);
    expect(group.element.closest('label')).toBeNull();
    await group.setValue(false);
    await flushPromises();
    expect(settings).toMatchObject({ 'group-everyone': false, title: true, poll: false });
    expect(counts()).toEqual(['Титр, Голосование, Перерыв', '2 из 2', '3 из 3']);
    expect([isShown('Титр'), isShown('Языки')]).toEqual([false, true]);

    await group.setValue(true);
    await flushPromises();
    expect([toggle('Титр').element.checked, toggle('Голосование').element.checked]).toEqual([
      true,
      false,
    ]);

    refuse();
    await group.setValue(false);
    await flushPromises();
    expect([group.element.checked, isShown('Титр')]).toEqual([true, true]);
  });

  it('оформление раскрывается шестерёнкой, сохраняется и сбрасывается', async () => {
    const { press, settings, refuse } = await open({ 'title-size': 'large' });
    expect(form.findAll('select')).toHaveLength(0);
    await press('Настроить: Титр');
    // Повтор «Титр:» нужен только плоскому списку VTTG.
    expect(
      form
        .findAll('.qol-feature__fields label')
        .map((it) => it.element.firstChild?.textContent?.trim()),
    ).toEqual(['Шрифт', 'Размер', 'Цвет', 'Фон', 'Сколько показывать']);
    const size = form.findAll<HTMLSelectElement>('select')[1]!;
    expect(size.element.value).toBe('large');
    await size.setValue('small');
    await flushPromises();
    expect(settings['title-size']).toBe('small');

    await form.get('.qol-feature__reset').trigger('click');
    await flushPromises();
    expect(settings['title-size']).toBe('normal');
    expect(form.find('.qol-feature__reset').exists()).toBe(false);

    refuse();
    await size.setValue('large');
    await flushPromises();
    expect(size.element.value).toBe('normal');
  });

  it('сброс не останавливается на отказе и называет, что осталось', async () => {
    const { api, press, settings } = await open({
      'title-font': 'plain',
      'title-size': 'large',
      'title-color': 'gold',
    });
    const changed = declared.filter(({ key }) => /^title-(font|size|color)$/.test(key));
    const isDefault = () => changed.map(({ key, default: value }) => settings[key] === value);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { set } = api.settings;
    api.settings.set = async (key, value) => {
      if (key === 'title-size') throw new Error('Нет связи');
      await set(key, value);
    };
    await press('Настроить: Титр');
    await form.get('.qol-feature__reset').trigger('click');
    await flushPromises();
    expect(isDefault()).toEqual(changed.map(({ key }) => key !== 'title-size'));
    expect(form.get('[role="alert"]').text()).toBe('Не сброшено: Размер');

    api.settings.set = set;
    await form.get('.qol-feature__reset').trigger('click');
    await flushPromises();
    expect(isDefault()).toEqual([true, true, true]);
    expect(form.find('[role="alert"]').exists()).toBe(false);
  });

  it('примеры команд в подсказках копируются без невидимых знаков', async () => {
    await open();
    for (const [index] of sections.entries()) {
      await form.findAll('[role="tab"]')[index]!.trigger('click');
      for (const button of form.findAll('button[aria-expanded="false"]'))
        await button.trigger('click');
      const hints = form.findAll('.qol-feature__hint').map((it) => it.element.textContent ?? '');
      expect(hints.length).toBeGreaterThan(0);
      expect(hints.join()).not.toMatch(/[\u200B-\u200F\u2060\uFEFF]/);
    }
  });

  it('«По умолчанию» не предлагает стереть свой список языков', async () => {
    await open({ languages: 'Драконий' });
    await form.get('button[aria-label="Настроить: Языки"]').trigger('click');
    expect(form.find('.qol-feature__fields input').exists()).toBe(true);
    expect(form.find('.qol-feature__reset').exists()).toBe(false);
  });

  it('образцы рисуются для каждого варианта оформления', async () => {
    const { press, change } = await open();
    await press('Настроить: Титр');
    await form.get('.qol-feature__play').trigger('click');
    expect(form.get('.qol-title-sample').text()).toBe('Три дня спустя');

    await form.findAll('[role="tab"]')[1]!.trigger('click');
    await press('Настроить: Кольцо хода');
    for (const { value } of declared.find(({ key }) => key === 'turn-ring-shape')!.options!) {
      change('turn-ring-shape', value);
      await flushPromises();
      const drawn = form.get('.qol-ring-sample').html();
      expect(drawn, value).toMatch(/<(path|circle|rect)[^>]*stroke/);
      expect(drawn, value).not.toMatch(/NaN|undefined/);
    }

    await press('Настроить: Босс-бар');
    const numbers = () => form.get('.qol-boss-sample').text();
    expect(numbers()).toContain('110 / 178');
    await form.get('.qol-boss-sample + button').trigger('click');
    expect(numbers()).toContain('75 / 178');
  });

  it('функция открывает окно на своих настройках', async () => {
    const { modals } = await open();
    openSettings('boss-bar');
    form.unmount();
    expect(modals.size).toBe(1);
    const { component, props } = modals.get('modal')!;
    form = mount(component, { props });
    expect(form.get('[aria-selected="true"]').text()).toContain('Боевая магия');
    expect(form.findAll('.qol-feature__look')).toHaveLength(1);
    expect(form.find('.qol-boss-sample').exists()).toBe(true);

    stops.splice(0).forEach((stop) => stop());
    openSettings('boss-bar');
    expect(modals.size).toBe(0);
  });

  it('подробности открываются значком «i»', async () => {
    const { press } = await open();
    await press('Подробнее: Голосование');
    expect(form.get('.qol-feature__hint').text()).toContain('@ *Тролль');
  });

  it('кнопка забывает прежних мастеров и сообщает об отказе', async () => {
    const { settings, notices, refuse } = await open({ masters: '["former"]' });
    const press = async () => {
      await form.get('.qol-settings__masters button').trigger('click');
      await flushPromises();
    };
    await press();
    expect(settings.masters).toBe(`["${USER_ID}"]`);
    expect(notices.at(-1)).toContain('Прежние мастера забыты');
    refuse();
    await press();
    expect(notices.at(-1)).toBe('Прежние мастера не забыты: Нет связи');
  });

  it('игроку раздел не показывает', () => {
    const { api, slots } = createApi({}, { isGM: false });
    stops.push(showSettings(api, sections));
    expect(slots.size).toBe(0);
  });
});
