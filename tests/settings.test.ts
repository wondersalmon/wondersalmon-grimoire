// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';

import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { listEntries, sections } from '../src/sections';
import { showSettings } from '../src/settings';
import { openSettings } from '../src/settings/opener';
import type { SettingDefinition, SettingValue } from '../src/shared/vttg';
import { createApi } from './fakeApi';

const { settings: declared } = JSON.parse(
  readFileSync('module.json', 'utf8'),
) as { settings: Array<SettingDefinition & { default: SettingValue }> };

const stops: Array<() => void> = [];
let form: VueWrapper;
afterEach(() => {
  form?.unmount();
  stops.splice(0).forEach((stop) => stop());
  vi.restoreAllMocks();
});

async function open(changed: Record<string, SettingValue> = {}) {
  const settings = { ...Object.fromEntries(declared.map((it) => [it.key, it.default])), ...changed };
  const fake = createApi(settings);
  fake.definitions.push(...declared);
  stops.push(showSettings(fake.api, sections));
  await mount(fake.slots.get('settings:sections')!).get('button').trigger('click');
  const { component, props } = fake.modals.get('modal')!;
  form = mount(component, { props });

  const find = <T extends HTMLElement>(selector: string) => form.get<T>(selector);
  return {
    ...fake,
    settings,
    toggle: (label: string) => find<HTMLInputElement>(`input[aria-label="${label}"]`),
    press: (label: string) => find(`button[aria-label="${label}"]`).trigger('click'),
    tabs: () => form.findAll('[role="tab"]').map((it) => it.text().replace(/\s+/g, ' ')),
    refuse() {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      fake.api.settings.set = async () => {
        throw new Error('Нет связи');
      };
    },
  };
}

describe('окно «Гримуар мастера»', () => {
  it('показывает разделы вкладками, а в них все функции по группам', async () => {
    const { tabs } = await open();
    expect(tabs()).toEqual(['Бытовая магия 8 из 8', 'Боевая магия 7 из 8']);
    for (const [index, section] of sections.entries()) {
      await form.findAll('[role="tab"]')[index]!.trigger('click');
      const titles = section.groups.map(({ title }) => title);
      expect(form.findAll('h3').map((it) => it.text())).toEqual(titles);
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
    const { toggle, settings, notices, refuse, tabs } = await open();
    await toggle('Титр').setValue(false);
    await flushPromises();
    expect(settings.title).toBe(false);
    expect(tabs()[0]).toContain('7 из 8');

    refuse();
    await toggle('Титр').setValue(true);
    await flushPromises();
    expect(toggle('Титр').element.checked).toBe(false);
    expect(notices.at(-1)).toContain('Настройка не сохранилась');
  });

  it('выключенный раздел гасит функции, но помнит их состояние', async () => {
    const { toggle, refuse, tabs } = await open();
    const section = toggle('Весь раздел: «Бытовая магия»');
    await section.setValue(false);
    await flushPromises();
    expect([toggle('Титр').element.checked, toggle('Титр').element.disabled]).toEqual([true, true]);
    expect(tabs()[0]).toContain('выключен');

    refuse();
    await section.setValue(true);
    await flushPromises();
    expect([section.element.checked, toggle('Титр').element.disabled]).toEqual([false, true]);
  });

  it('оформление раскрывается шестерёнкой, сохраняется и сбрасывается', async () => {
    const { press, settings, refuse } = await open({ 'title-size': 'large' });
    expect(form.findAll('select')).toHaveLength(0);
    await press('Настроить: Титр');
    // Повтор «Титр:» нужен только плоскому списку VTTG.
    expect(form.findAll('.qol-feature__fields label').map((it) => it.element.firstChild?.textContent?.trim()))
      .toEqual(['Шрифт', 'Размер', 'Цвет', 'Фон', 'Сколько показывать']);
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

  it('«Как было» не предлагает стереть свой список языков', async () => {
    await open({ languages: 'Драконий' });
    await form.get('button[aria-label="Настроить: Языки"]').trigger('click');
    expect(form.find('.qol-feature__fields input').exists()).toBe(true);
    expect(form.find('.qol-feature__reset').exists()).toBe(false);
  });

  it('образцы рисуются для каждого варианта оформления', async () => {
    const { press, change } = await open();
    await press('Настроить: Титр');
    await form.get('.qol-title-sample__play').trigger('click');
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

  it('игроку раздел не показывает', () => {
    const { api, slots } = createApi({}, { isGM: false });
    stops.push(showSettings(api, sections));
    expect(slots.size).toBe(0);
  });
});
