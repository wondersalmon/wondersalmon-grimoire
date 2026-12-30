// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AUTHOR_DELAY, reminder } from '../src/reminder';
import { isDue, parseReminder, type Reminder, schedule } from '../src/reminder/schedule';
import { hasTurnLeft } from '../src/shared/turnOrder';
import type { CombatEntry, Encounter } from '../src/shared/vttg';
import { createApi, USER_ID } from './fakeApi';

const entry = (actorId: string, total: number): CombatEntry => ({
  actorId,
  actorName: actorId,
  total,
  ownerIds: [],
});

/** Очередь: огр, крыса, герой. */
const encounter = (
  currentTurnIndex: number,
  round = 1,
  more: Partial<Encounter> = {},
): Encounter => ({
  id: 'fight',
  entries: [entry('ogre', 20), entry('rat', 15), entry('hero', 10)],
  round,
  currentTurnIndex,
  isActive: true,
  ...more,
});

const saved = (more: Partial<Reminder> = {}): Reminder => ({
  id: 'one',
  encounterId: 'fight',
  actorId: 'ogre',
  actorName: 'ogre',
  text: 'Щит спадает',
  round: 2,
  lastRound: 2,
  audience: 'none',
  authorId: USER_ID,
  ...more,
});

const NOTICE = 'Напоминание: ogre: Щит спадает';

let stop = () => {};
afterEach(() => {
  sessionStorage.clear();
  stop();
  stop = () => {};
  vi.useRealTimers();
});

describe('срок', () => {
  it('считает раунды от текущего', () => {
    expect(schedule({ round: 3 }, { actorId: 'ogre' }, 'ogre', 2)).toEqual({
      round: 5,
      lastRound: 5,
    });
  });

  it('ноль раундов — ближайший ход', () => {
    expect(schedule({ round: 3 }, { actorId: 'rat' }, 'ogre', 0)).toEqual({
      round: 3,
      lastRound: 4,
    });
    expect(schedule({ round: 3 }, { actorId: 'ogre' }, 'ogre', 0)).toEqual({
      round: 4,
      lastRound: 4,
    });
  });

  it('ноль раундов у того, кто походит в этом раунде ещё раз, — этот же раунд', () => {
    const twice = [entry('ogre', 20), { ...entry('ogre', 5), entryId: 'extra' }, entry('rat', 15)];
    const at = (index: number) => hasTurnLeft(encounter(index, 1, { entries: twice }), 'ogre');
    expect([at(0), at(2)]).toEqual([true, false]);
    expect(schedule({ round: 3 }, { actorId: 'ogre' }, 'ogre', 0, true)).toEqual({
      round: 3,
      lastRound: 4,
    });
  });

  it('до первого хода считает от первого раунда', () => {
    expect(schedule({ round: 0 }, null, 'ogre', 0)).toEqual({ round: 1, lastRound: 1 });
    expect(schedule({ round: 0 }, null, 'ogre', 1)).toEqual({ round: 2, lastRound: 2 });
    // Ходившего сейчас убрали: бой идёт, но хода нет ни у кого.
    expect(schedule({ round: 3 }, null, 'ogre', 0)).toEqual({ round: 3, lastRound: 4 });
  });

  it('ждёт хода участника', () => {
    const { entries } = encounter(0);
    const turn = (actorId: string, round: number, encounterId = 'fight') => ({
      actorId,
      round,
      encounterId,
    });
    expect(isDue(saved(), turn('ogre', 1), entries)).toBe(false);
    expect(isDue(saved(), turn('rat', 2), entries)).toBe(false);
    expect(isDue(saved(), turn('ogre', 2), entries)).toBe(true);
    expect(isDue(saved(), turn('ogre', 2, 'other'), entries)).toBe(false);
    // Список участников неизвестен: не решаем, что его убрали.
    expect(isDue(saved(), turn('rat', 2), null)).toBe(false);
  });

  it('не ждёт того, кого убрали или пропустили', () => {
    const { entries } = encounter(0);
    const turn = { encounterId: 'fight', actorId: 'rat', round: 2 };
    expect(isDue(saved(), turn, [entry('rat', 15)])).toBe(true);
    expect(isDue(saved(), { ...turn, round: 1 }, [entry('rat', 15)])).toBe(false);
    expect(isDue(saved(), { ...turn, round: 3 }, entries)).toBe(true);
    expect(isDue(saved({ lastRound: 3 }), { ...turn, round: 3 }, entries)).toBe(false);
  });

  it('негодную запись не читает', () => {
    expect(parseReminder(saved())).toEqual(saved());
    expect(parseReminder(null)).toBeNull();
    expect(parseReminder({ ...saved(), round: '2' })).toBeNull();
    expect(parseReminder({ ...saved(), text: '' })).toBeNull();
    expect(parseReminder({ ...saved(), audience: 'кто-то' })?.audience).toBe('none');
  });
});

describe('напоминание', () => {
  async function setup({
    isGM = true,
    state = encounter(0) as Encounter | null,
    stored = [] as Reminder[],
    canRead = true,
  } = {}) {
    const table = createApi({}, { isGM, moduleId: 'wondersalmon-grimoire' });
    if (!canRead) table.api.storage.getAll = () => Promise.reject(new Error('Нет связи'));
    for (const it of stored) table.stored.set(`reminder-${it.id}`, it);
    table.addToken({ sceneId: 'scene', tokenId: 'token-ogre' }, { x: 0, y: 0, actorId: 'ogre' });
    table.addToken({ sceneId: 'scene', tokenId: 'token-cat' }, { x: 0, y: 0, actorId: 'cat' });
    if (state) table.setEncounter(state);
    stop = reminder.start(table.api);
    await flushPromises();

    const context = { sceneId: 'scene', tokenId: 'token-ogre' };
    const open = () => {
      table.menu.get('reminder')!.onSelect(context);
      return mount(table.modals.get('modal')!.component);
    };
    async function add(text: string, rounds: number, audience = 'none') {
      const view = open();
      await view.get('input[type="text"]').setValue(text);
      await view.get('input[type="number"]').setValue(rounds);
      await view.get('select').setValue(audience);
      await view.get('form').trigger('submit');
      await flushPromises();
      return view;
    }
    return { ...table, context, open, add };
  }

  it('пункт меню есть только у участников идущего боя', async () => {
    const { menu, context, setEncounter } = await setup();
    const isShown = (tokenId = context.tokenId) =>
      menu.get('reminder')!.isVisible!({ ...context, tokenId });
    expect(isShown()).toBe(true);
    expect(isShown('token-cat')).toBe(false);
    setEncounter(encounter(0, 1, { isActive: false }));
    expect(isShown()).toBe(false);
    setEncounter(null);
    expect(isShown()).toBe(false);
  });

  describe('у игрока', () => {
    const own = () => {
      const state = encounter(1);
      return {
        ...state,
        entries: state.entries.map((it) =>
          it.actorId === 'ogre' ? { ...it, ownerIds: [USER_ID] } : it,
        ),
      };
    };
    const at = (index: number, round = 1) => ({ ...own(), currentTurnIndex: index, round });

    async function plan(text: string, rounds: number, state = own()) {
      const table = await setup({ isGM: false, state });
      const view = table.open();
      await view.get('input[type="text"]').setValue(text);
      await view.get('input[type="number"]').setValue(rounds);
      await view.get('form').trigger('submit');
      await flushPromises();
      return { ...table, view };
    }

    it('пункт меню есть только на своём персонаже', async () => {
      const { menu, context, setEncounter } = await setup({ isGM: false, state: own() });
      const { isVisible, gmOnly, group } = menu.get('reminder')!;
      expect([gmOnly, group]).toEqual([undefined, undefined]);
      expect(isVisible!(context)).toBe(true);
      setEncounter(encounter(0));
      expect(isVisible!(context)).toBe(false);
    });

    it('срабатывает у него самого и в чат не пишет', async () => {
      const { view, setEncounter, notices, messages, stored, api } = await plan('Щит спадает', 1);
      expect(view.find('select').exists()).toBe(false);
      expect(stored.size).toBe(0);
      expect(api.settings.get('my-reminders')).toContain('Щит спадает');

      setEncounter(at(0, 2));
      await flushPromises();
      expect(notices).toEqual([NOTICE]);
      expect(messages).toEqual([]);
      expect(api.settings.get('my-reminders')).toBe('');
      setEncounter(at(1, 2));
      setEncounter(at(0, 2));
      expect(notices).toHaveLength(1);
    });

    it('переживает перезагрузку страницы', async () => {
      const { api, hooks, notices, setEncounter } = await plan('Щит спадает', 1);
      stop();
      expect(hooks.size).toBe(0);
      stop = reminder.start(api);
      await flushPromises();
      setEncounter(at(0, 2));
      expect(notices).toEqual([NOTICE]);
    });

    it('говорит, когда места больше нет', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { view, notices } = await plan('я'.repeat(80), 1);
      for (let count = 0; count < 4; count += 1) {
        await view.get('input[type="text"]').setValue('я'.repeat(80));
        await view.get('form').trigger('submit');
        await flushPromises();
      }
      expect(notices.at(-1)).toContain('Больше не помещается');
      vi.restoreAllMocks();
    });

    it('не удалилось: остаётся в списке', async () => {
      const { api, open, notices } = await plan('Щит спадает', 3);
      const { set } = api.settings;
      api.settings.set = () => Promise.reject(new Error('Нет связи'));
      const view = open();
      await view.get('li button').trigger('click');
      await flushPromises();
      expect(notices.at(-1)).toContain('Не удалось убрать напоминание');
      expect(view.findAll('li')).toHaveLength(1);
      api.settings.set = set;
      await view.get('li button').trigger('click');
      await flushPromises();
      expect([view.findAll('li').length, api.settings.get('my-reminders')]).toEqual([0, '']);
    });

    it('испорченную настройку считает пустой', async () => {
      const { api, menu } = await setup({ isGM: false, state: own() });
      stop();
      for (const broken of ['{', '5', '[1,["a"]]']) {
        await api.settings.set('my-reminders', broken);
        stop = reminder.start(api);
        await flushPromises();
        expect(menu.has('reminder')).toBe(true);
        stop();
      }
    });
  });

  it('срабатывает в начале хода один раз, даже после отката', async () => {
    const { add, setEncounter, notices, stored, modals } = await setup();
    await add('Щит спадает', 1);
    expect(modals.size).toBe(0);
    expect(stored.size).toBe(1);

    setEncounter(encounter(1));
    setEncounter(encounter(2));
    expect(notices).toEqual([]);
    setEncounter(encounter(0, 2));
    expect(notices).toEqual([NOTICE]);
    await flushPromises();
    expect(stored.size).toBe(0);

    setEncounter(encounter(2, 1));
    setEncounter(encounter(0, 2));
    expect(notices).toHaveLength(1);
  });

  it('участника убрали из боя: приходит с началом раунда', async () => {
    const { setEncounter, notices } = await setup({ stored: [saved()] });
    const entries = [entry('rat', 15), entry('hero', 10)];
    setEncounter(encounter(1, 1, { entries }));
    expect(notices).toEqual([]);
    setEncounter(encounter(0, 2, { entries }));
    expect(notices).toEqual([NOTICE]);
  });

  it('ход начался, пока страница мастера была закрыта', async () => {
    const { notices } = await setup({ state: encounter(0, 2), stored: [saved()] });
    expect(notices).toEqual([NOTICE]);
  });

  it('бой пришёл после входа в мир: напоминания целы', async () => {
    const { stored, notices, setEncounter } = await setup({ state: null, stored: [saved()] });
    expect(stored.size).toBe(1);
    setEncounter(encounter(1));
    await flushPromises();
    expect([stored.size, notices.length]).toEqual([1, 0]);
  });

  it('напоминания прошлого боя стирает, а законченный можно продолжить', async () => {
    const { stored, setEncounter, notices } = await setup({
      stored: [saved(), saved({ id: 'old', encounterId: 'before' })],
    });
    expect([...stored.keys()]).toEqual(['reminder-one']);
    setEncounter(encounter(2, 1, { isActive: false }));
    await flushPromises();
    setEncounter(encounter(2));
    setEncounter(encounter(0, 2));
    expect(notices).toEqual([NOTICE]);
  });

  it('новый бой стирает напоминания старого', async () => {
    const { stored, setEncounter, notices } = await setup({ stored: [saved()] });
    setEncounter(encounter(-1, 0, { id: 'next', entries: [] }));
    await flushPromises();
    expect([stored.size, notices.length]).toEqual([0, 0]);
  });

  it('чужие ключи хранилища не трогает', async () => {
    const table = createApi({}, { moduleId: 'wondersalmon-grimoire' });
    table.stored.set('other', saved({ encounterId: 'before' }));
    table.setEncounter(encounter(0));
    stop = reminder.start(table.api);
    await flushPromises();
    expect([...table.stored.keys()]).toEqual(['other']);
  });

  it('окно показывает срок, список и убирает лишнее', async () => {
    const { add, open, stored } = await setup();
    await add('Щит спадает', 3);
    const view = open();
    expect(view.get('li').text()).toContain('раунд 4');
    await view.get('input[type="number"]').setValue('');
    expect(view.get('.qol-reminder__hint').text()).toContain('целое число');
    await view.get('input[type="number"]').setValue(2);
    expect(view.get('.qol-reminder__hint').text()).toContain('раунд 3');
    await view.get('li button').trigger('click');
    await flushPromises();
    expect(view.find('li').exists()).toBe(false);
    expect(stored.size).toBe(0);
  });

  it('окно не ставит напоминание тому, кого в бою уже нет', async () => {
    const { open, setEncounter, stored } = await setup();
    const view = open();
    await view.get('input[type="text"]').setValue('Щит спадает');
    const entries = [entry('rat', 15)];
    for (const more of [{ entries }, { id: 'next' }, { isActive: false }]) {
      setEncounter(encounter(0, 1, more));
      await view.get('form').trigger('submit');
      await flushPromises();
      expect(view.get('.qol-reminder__hint').text()).toContain('не в бою');
    }
    expect(stored.size).toBe(0);
  });

  it('ход начался, пока напоминание записывалось', async () => {
    const { api, add, setEncounter, notices } = await setup({ state: encounter(2) });
    const { set } = api.storage;
    api.storage.set = async (key, value) => {
      setEncounter(encounter(0, 2));
      await set(key, value);
    };
    await add('Щит спадает', 1);
    expect(notices).toEqual([NOTICE]);
  });

  it('сбой удаления не мешает убрать остальные и не повторяет напоминание', async () => {
    const { api, setEncounter, stored, notices } = await setup({
      stored: [saved(), saved({ id: 'two', text: 'Яд' })],
    });
    const remove = api.storage.delete;
    api.storage.delete = (key) =>
      key === 'reminder-one' ? Promise.reject(new Error('Нет связи')) : remove(key);
    setEncounter(encounter(0, 2));
    await flushPromises();
    expect([...stored.keys()]).toEqual(['reminder-one']);
    setEncounter(encounter(1, 2));
    setEncounter(encounter(0, 2));
    expect(notices.filter((it) => it === NOTICE)).toHaveLength(1);
    // О том, что стереть не выходит, говорит один раз, а пробует и дальше.
    expect(notices.filter((it) => it.includes('Не удалось убрать'))).toHaveLength(1);
    api.storage.delete = remove;
    setEncounter(encounter(1, 3));
    await flushPromises();
    expect(stored.size).toBe(0);
  });

  it('сработавшее и не удалённое молчит и после перезагрузки страницы', async () => {
    const { api, setEncounter, notices } = await setup({ stored: [saved()] });
    const remove = api.storage.delete;
    api.storage.delete = () => Promise.reject(new Error('Нет связи'));
    setEncounter(encounter(0, 2));
    await flushPromises();
    stop();
    notices.length = 0;
    stop = reminder.start(api);
    await flushPromises();
    expect(notices).toEqual(['Не удалось убрать напоминание: Нет связи']);
    api.storage.delete = remove;
  });

  it('не удалилось: остаётся в списке, и убрать можно снова', async () => {
    const { api, open, stored, notices } = await setup({ stored: [saved()] });
    const remove = api.storage.delete;
    api.storage.delete = () => Promise.reject(new Error('Нет связи'));
    const view = open();
    await view.get('li button').trigger('click');
    await flushPromises();
    expect(notices).toEqual(['Не удалось убрать напоминание: Нет связи']);
    expect(view.findAll('li')).toHaveLength(1);
    api.storage.delete = remove;
    await view.get('li button').trigger('click');
    await flushPromises();
    expect([view.findAll('li').length, stored.size]).toEqual([0, 0]);
  });

  it('пустое и негодное не сохраняет', async () => {
    const { add, stored } = await setup();
    await add('  ', 1);
    await add('Щит спадает', -1);
    await add('Щит спадает', 1.5);
    expect(stored.size).toBe(0);
  });

  it('сбой записи оставляет окно с текстом', async () => {
    const { api, add, modals, notices } = await setup();
    api.storage.set = () => Promise.reject(new Error('Нет связи'));
    const view = await add('Щит спадает', 1);
    expect(modals.size).toBe(1);
    expect(view.get<HTMLInputElement>('input[type="text"]').element.value).toBe('Щит спадает');
    expect(notices).toEqual(['Напоминание не сохранилось: Нет связи']);
  });

  it('хранилище не читается: новые напоминания работают', async () => {
    const { add, setEncounter, notices } = await setup({ canRead: false });
    expect(notices).toEqual(['Не удалось прочитать напоминания: Нет связи']);
    await add('Щит спадает', 1);
    setEncounter(encounter(0, 2));
    expect(notices.at(-1)).toBe(NOTICE);
  });

  it('выключение снимает хуки, меню и окно', async () => {
    const { open, menu, hooks, modals } = await setup();
    open();
    stop();
    expect([menu.size, hooks.size, modals.size]).toEqual([0, 0, 0]);
  });

  describe('чат', () => {
    beforeEach(() => void vi.useFakeTimers());

    it('пишет сразу за автора и не выдаёт имени', async () => {
      const { setEncounter, messages } = await setup({ stored: [saved({ audience: 'all' })] });
      setEncounter(encounter(0, 2));
      expect(messages).toHaveLength(1);
      expect(messages[0]).toMatchObject({ content: 'Напоминание: Щит спадает', gmOnly: false });
      expect(JSON.stringify(messages[0])).not.toContain('ogre');
    });

    it('только мастерам', async () => {
      const { setEncounter, messages } = await setup({ stored: [saved({ audience: 'gm' })] });
      setEncounter(encounter(0, 2));
      expect(messages[0]).toMatchObject({ gmOnly: true });
    });

    it('второй мастер пишет, только если автор промолчал', async () => {
      const mine = saved({ audience: 'all', authorId: 'other' });
      const { setEncounter, messages, notices } = await setup({ stored: [mine] });
      setEncounter(encounter(0, 2));
      expect([messages.length, notices.length]).toEqual([0, 1]);
      await vi.advanceTimersByTimeAsync(AUTHOR_DELAY * 2);
      expect(messages).toHaveLength(1);
    });

    it('второй мастер пишет и тогда, когда запись не стёрлась', async () => {
      const mine = saved({ audience: 'all', authorId: 'other' });
      const { api, setEncounter, messages } = await setup({ stored: [mine] });
      api.storage.delete = () => Promise.reject(new Error('Нет связи'));
      setEncounter(encounter(0, 2));
      await vi.advanceTimersByTimeAsync(AUTHOR_DELAY * 2);
      setEncounter(encounter(1, 2));
      setEncounter(encounter(0, 2));
      await vi.advanceTimersByTimeAsync(AUTHOR_DELAY * 2);
      expect(messages).toHaveLength(1);
    });

    it('отменённое автором в чат не попадает', async () => {
      const mine = saved({ audience: 'all', authorId: 'other' });
      const { setEncounter, messages, stored } = await setup({ stored: [mine] });
      // Автор убрал напоминание, а сообщение об этом до нас не дошло.
      stored.clear();
      setEncounter(encounter(0, 2));
      await vi.advanceTimersByTimeAsync(AUTHOR_DELAY * 2);
      expect(messages).toEqual([]);
    });

    it('выключение отменяет отложенное сообщение', async () => {
      const mine = saved({ audience: 'all', authorId: 'other' });
      const { setEncounter, messages } = await setup({ stored: [mine] });
      setEncounter(encounter(0, 2));
      await vi.advanceTimersByTimeAsync(0);
      stop();
      await vi.advanceTimersByTimeAsync(AUTHOR_DELAY * 2);
      expect(messages).toEqual([]);
    });

    it('второй мастер не повторяет сообщение автора', async () => {
      const mine = saved({ audience: 'all', authorId: 'other' });
      const { setEncounter, messages } = await setup({ stored: [mine] });
      setEncounter(encounter(0, 2));
      const moduleData = { 'wondersalmon-grimoire': { reminder: 'one' } };
      messages.push({ id: 'theirs', type: 'text', content: '', moduleData });
      await vi.advanceTimersByTimeAsync(AUTHOR_DELAY * 2);
      expect(messages).toHaveLength(1);
    });
  });

  it('узнаёт о правке другого мастера', async () => {
    const { stored, receive, setEncounter, notices, calls, add } = await setup();
    stored.set('reminder-one', saved());
    receive('reminders-changed', null);
    await flushPromises();
    setEncounter(encounter(0, 2));
    expect(notices).toEqual([NOTICE]);
    await add('Ещё', 1);
    expect(calls).toContainEqual(['socket.emit', 'reminders-changed', null, { to: 'gm' }]);
  });
});
