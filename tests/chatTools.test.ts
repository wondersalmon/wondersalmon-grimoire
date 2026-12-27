// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { chatToJournal } from '../src/chat-to-journal';
import { hasText, toNoteLine, toPlainText } from '../src/chat-to-journal/noteText';
import { title } from '../src/title';
import { FADE } from '../src/title/caption';
import type { ChatMessage } from '../src/shared/vttg';
import { createApi, USER_ID } from './fakeApi';

const DURATION = 7000;

let stop = () => {};
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  stop();
  vi.useRealTimers();
});

describe('титр', () => {
  function setup(isGM = true) {
    const fake = createApi({}, { isGM });
    const stopTitle = title.start(fake.api);
    const overlay = mount(fake.slots.get('scene:overlay')!);
    stop = () => {
      overlay.unmount();
      stopTitle();
    };
    const run = (argumentsText: string) => fake.commands.get('титр')!.run({ argumentsText });
    const shown = () => document.querySelector('.qol-title')?.textContent.trim();
    return { ...fake, run, shown };
  }

  it('показывает надпись и гасит её сам', async () => {
    const { run, shown } = setup();
    expect(run(' Три дня спустя ')).toBeUndefined();
    await nextTick();
    expect(shown()).toBe('Три дня спустя');

    vi.advanceTimersByTime(DURATION);
    await nextTick();
    expect(shown()).toBeUndefined();
  });

  it('берёт оформление из настроек', async () => {
    const { change, run } = setup();
    change('title-background', 'band');
    change('title-size', 'large');
    change('title-color', 'gold');
    change('title-font', 'poster');
    run('Глава первая');
    await nextTick();
    const card = document.querySelector<HTMLElement>('.qol-title')!;
    expect(card.classList.contains('qol-title--band')).toBe(true);
    expect(card.style.getPropertyValue('--qol-title-scale')).toBe('1.35');
    expect(card.style.getPropertyValue('--qol-accent')).toBe('#facc15');
    expect(card.style.fontFamily).toContain('Impact');

    // Титр уже на экране.
    change('title-background', 'full');
    await nextTick();
    expect(document.querySelector('.qol-title--full')).toBe(card);
  });

  it('снимает подписки на оформление и при сбое запуска', () => {
    const { api, subscriptions } = createApi();
    const stopTitle = title.start(api);
    expect(subscriptions()).toBe(5);
    stopTitle();
    expect(subscriptions()).toBe(0);

    const broken = createApi();
    broken.api.extensions.register = () => {
      throw new Error('Access denied');
    };
    expect(() => title.start(broken.api)).toThrow('Access denied');
    expect(broken.subscriptions()).toBe(0);
  });

  it('в чате оформлен карточкой, а на экран идёт текст сообщения', () => {
    const { run, messages } = setup();
    run('Глава первая');
    expect(messages).toMatchObject([
      { content: 'Глава первая', blocks: [{ title: 'Титр', rows: [{ name: 'Глава первая' }] }] },
    ]);
  });

  it('новый титр сменяет прежний и живёт полный срок', async () => {
    const { run, shown } = setup();
    run('Первый');
    vi.advanceTimersByTime(DURATION - 1000);
    run('Второй');
    vi.advanceTimersByTime(DURATION - 1000);
    await nextTick();
    expect(shown()).toBe('Второй');
  });

  it('не отправляет пустой и слишком длинный текст', () => {
    const { run, messages } = setup();
    expect(run('  ')).toContain('Напишите текст');
    expect(run('а'.repeat(121))).toContain('длиннее');
    expect(messages).toEqual([]);
  });

  it('держится столько, сколько выбрано в настройке', async () => {
    const { change, run, shown } = setup();
    change('title-time', 'longest');
    run('Долго');
    vi.advanceTimersByTime(14_999);
    await nextTick();
    expect(shown()).toBe('Долго');
    vi.advanceTimersByTime(1);
    await nextTick();
    expect(shown()).toBeUndefined();
  });

  it('занятое другое имя не мешает основному', () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const { api, commands } = createApi();
    const register = api.chat.registerCommand;
    api.chat.registerCommand = (command) => {
      if (command.aliases?.includes('title')) throw new TypeError('Имя занято');
      register(command);
    };
    const stopTitle = title.start(api);
    expect([...commands.keys()]).toEqual(['титр']);
    stopTitle();
    expect(commands.size).toBe(0);
    vi.restoreAllMocks();
  });

  describe('закрепление', () => {
    const pin = () => document.querySelector<HTMLButtonElement>('.qol-title__pin');
    const sent = (calls: unknown[][]) =>
      calls
        .filter(([name, event]) => name === 'socket.emit' && event === 'title:pin')
        .map((it) => it[2]);
    const moduleData = { 'wondersalmon-grimoire': { title: true } };
    const message = { id: 'm1', type: 'text', content: 'Глава первая', moduleData } as never;

    it('кнопка мастера оставляет титр у всех, второй щелчок гасит', async () => {
      const { run, shown, calls } = setup();
      run('Глава первая');
      await nextTick();
      pin()!.click();
      vi.advanceTimersByTime(60_000);
      await nextTick();
      expect(shown()).toBe('Глава первая');
      expect(pin()!.getAttribute('aria-pressed')).toBe('true');

      pin()!.click();
      vi.advanceTimersByTime(FADE);
      await nextTick();
      expect(shown()).toBeUndefined();
      expect(sent(calls)).toEqual([
        { id: 'message-1', isPinned: true },
        { id: 'message-1', isPinned: false },
      ]);
    });

    it('у игрока кнопки нет, а погасший титр возвращается из чата', async () => {
      const { emit, messages, receive, shown } = setup(false);
      messages.push(message);
      emit('chat:message', message);
      await nextTick();
      expect(pin()).toBeNull();
      vi.advanceTimersByTime(DURATION);
      await nextTick();
      expect(shown()).toBeUndefined();

      receive('title:pin', { id: 'm1', isPinned: true });
      await nextTick();
      expect(shown()).toBe('Глава первая');
      receive('title:pin', { id: 'm1', isPinned: false });
      vi.advanceTimersByTime(FADE);
      await nextTick();
      expect(shown()).toBeUndefined();
      // Запоздалый ответ вошедшему не закрепляет его снова.
      receive('title:pin', { id: 'm1', isPinned: true });
      await nextTick();
      expect(shown()).toBeUndefined();
    });

    it('не показывает того, чего нет в чате', async () => {
      const { messages, receive, shown } = setup(false);
      messages.push({ id: 'plain', type: 'text', content: 'Обычное' } as never);
      receive('title:pin', { id: 'plain', isPinned: true });
      receive('title:pin', { id: 'missing', isPinned: true });
      receive('title:pin', null);
      await nextTick();
      expect(shown()).toBeUndefined();
    });

    it('новый титр сменяет закреплённый и отпускает его у всех', async () => {
      const { run, shown, calls } = setup();
      run('Первый');
      await nextTick();
      pin()!.click();
      run('Второй');
      await nextTick();
      expect(shown()).toBe('Второй');
      expect(sent(calls).at(-1)).toEqual({ id: 'message-1', isPinned: false });
      vi.advanceTimersByTime(DURATION);
      await nextTick();
      expect(shown()).toBeUndefined();
    });

    it('вошедший спрашивает о закреплённом титре, остальные отвечают', async () => {
      const { run, calls, receive } = setup();
      expect(calls).toContainEqual(['socket.emit', 'title:ask', { userId: USER_ID }]);
      receive('title:ask', { userId: 'guest' });
      expect(sent(calls)).toEqual([]);
      run('Глава первая');
      await nextTick();
      pin()!.click();
      receive('title:ask', { userId: 'guest' });
      expect(calls.at(-1)).toEqual([
        'socket.emit',
        'title:pin',
        { id: 'message-1', isPinned: true },
        { to: ['guest'] },
      ]);
    });
  });

  it('игрок видит титр, но команды у него нет', async () => {
    const { commands, emit, shown } = setup(false);
    expect(commands.size).toBe(0);
    const moduleData = { 'wondersalmon-grimoire': { title: true } };
    emit('chat:message', { id: '1', type: 'text', content: 'Обычное сообщение' });
    await nextTick();
    expect(shown()).toBeUndefined();
    emit('chat:message', { id: '2', type: 'text', content: 'Глава первая', moduleData });
    await nextTick();
    expect(shown()).toBe('Глава первая');
  });
});

describe('текст для журнала', () => {
  it('разметку чата переводит в обычный текст', () => {
    expect(toPlainText('<p>Раз <b>два</b></p><p>три<br>четыре</p>')).toBe('Раз два\nтри\nчетыре');
    expect(toPlainText('<script>alert(1)</script>Да')).toBe('Да');
    expect(toPlainText('ᚠᚢ <em><em><em>Незнакомый язык</em></em></em>')).toBe(
      'ᚠᚢ (Незнакомый язык)',
    );
    expect(toPlainText('<em>Я <em>тихо</em> говорю</em>')).toBe('Я тихо говорю');
  });

  it('чужой Markdown остаётся текстом', () => {
    const message = { content: '# Не *заголовок* {@roll 1к20}', authorName: 'Бард_1' };
    const line = toNoteLine({ id: '1', type: 'text', timestamp: 0, ...message });
    expect(line).toContain('**Бард\\_1**');
    expect(line).toContain('\\# Не \\*заголовок\\* \\{@roll 1к20\\}');
  });
});

describe('из чата в журнал', () => {
  const message = (content: string, more: Partial<ChatMessage> = {}): ChatMessage => ({
    id: content,
    type: 'text',
    content,
    authorName: 'Бард',
    timestamp: new Date(2026, 11, 24, 14, 5).getTime(),
    ...more,
  });

  beforeEach(() => localStorage.clear());

  function setup() {
    const fake = createApi();
    stop = chatToJournal.start(fake.api);
    const action = fake.messageActions.get('to-journal')!;
    const save = async (it: ChatMessage) => {
      const done = action.run({ message: it });
      await vi.advanceTimersByTimeAsync(5000);
      await done;
      await flushPromises();
    };
    return { ...fake, action, save };
  }

  it('кнопку узнаёт стиль, который делает её маленькой', () => {
    expect(setup().action.icon).toBe('tabler:book-download');
  });

  it('создаёт скрытую запись и дописывает в неё', async () => {
    const { save, notes } = setup();
    await save(message('Мельница'));
    await save(message('Подвал'));
    await save(message('Завтра', { timestamp: new Date(2026, 11, 25, 9, 0).getTime() }));

    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ title: 'Из чата', isHidden: true });
    expect(notes[0]!.pages.map((page) => page.title)).toEqual(['24.12.2026', '25.12.2026']);
    expect(notes[0]!.pages[0]!.content).toBe(
      '**Бард**, 14:05: Мельница\n\n**Бард**, 14:05: Подвал',
    );
  });

  it('не теряет сообщения, сохранённые подряд', async () => {
    const { action, notes } = setup();
    void action.run({ message: message('Раз') });
    void action.run({ message: message('Два') });
    await vi.advanceTimersByTimeAsync(5000);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.pages[0]!.content).toContain('Раз');
    expect(notes[0]!.pages[0]!.content).toContain('Два');
  });

  it('не теряет строку, с которой начинается уже сохранённая', async () => {
    const { api, action, notes } = setup();
    const { updatePage } = api.journal;
    // Сервер отвечает сразу, а запись обновляет позже.
    api.journal.updatePage = async (noteId, pageId, patch) => {
      setTimeout(() => void updatePage(noteId, pageId, patch), 400);
      return { ok: true, noteId, pageId };
    };
    for (const text of ['да, конечно', 'да', 'нет']) void action.run({ message: message(text) });
    await vi.advanceTimersByTimeAsync(9000);
    const lines = notes[0]!.pages[0]!.content!.split('\n\n');
    expect(lines.map((line) => line.split(': ')[1])).toEqual(['да, конечно', 'да', 'нет']);
  });

  it('повторное нажатие не пишет то же сообщение ещё раз', async () => {
    const { save, notes } = setup();
    await save(message('Мельница'));
    await save(message('Мельница'));
    await save(message('Мельница', { id: 'другое' }));
    expect(notes[0]!.pages[0]!.content!.match(/Мельница/g)).toHaveLength(2);
  });

  it('помнит сохранённое и после перезагрузки страницы', async () => {
    const { api, save, notes, messageActions } = setup();
    await save(message('Мельница'));
    stop();
    stop = chatToJournal.start(api);
    const again = messageActions.get('to-journal')!.run({ message: message('Мельница') });
    await vi.advanceTimersByTimeAsync(5000);
    await again;
    expect(notes[0]!.pages[0]!.content!.match(/Мельница/g)).toHaveLength(1);
  });

  it('строку, которую удалили из журнала, сохраняет снова', async () => {
    const { save, notes } = setup();
    await save(message('Мельница'));
    notes[0] = { ...notes[0]!, pages: [{ ...notes[0]!.pages[0]!, content: 'Своё' }] };
    await save(message('Мельница'));
    expect(notes[0]!.pages[0]!.content).toMatch(/^Своё[^]*Мельница$/);
  });

  describe('стол отстаёт от сервера', () => {
    /** Ответ приходит сразу, а журнал на столе меняется через `delay`. */
    function lag(api: ReturnType<typeof createApi>['api'], delay: number) {
      const { updatePage } = api.journal;
      api.journal.updatePage = async (noteId, pageId, patch) => {
        setTimeout(() => void updatePage(noteId, pageId, patch), delay);
        return { ok: true, noteId, pageId };
      };
    }
    const linesOf = (notes: ReturnType<typeof createApi>['notes']) =>
      notes[0]!.pages[0]!.content!.split('\n\n').map((it) => it.split(': ')[1]);

    it('дольше ожидания: строки всё равно не теряет', async () => {
      const { api, save, action, notes } = setup();
      await save(message('Раз'));
      lag(api, 8000);
      for (const text of ['Два', 'Три', 'Четыре']) void action.run({ message: message(text) });
      await vi.advanceTimersByTimeAsync(30_000);
      expect(linesOf(notes)).toEqual(['Раз', 'Два', 'Три', 'Четыре']);
    });

    it('чужую правку после своей не затирает', async () => {
      const { api, save, notes } = setup();
      await save(message('Раз'));
      lag(api, 4000);
      await save(message('Два'));
      const page = notes[0]!.pages[0]!;
      notes[0] = { ...notes[0]!, pages: [{ ...page, content: `${page.content}\n\nРуками: да` }] };
      await save(message('Три'));
      await vi.advanceTimersByTimeAsync(5000);
      expect(linesOf(notes)).toEqual(['Раз', 'Два', 'да', 'Три']);
    });

    it('строку, удалённую после опоздавшего обновления, не возвращает', async () => {
      const { api, save, notes } = setup();
      await save(message('Раз'));
      const before = notes[0]!;
      const { updatePage } = api.journal;
      lag(api, 4000);
      await save(message('Два'));
      await vi.advanceTimersByTimeAsync(2000);
      expect(linesOf(notes)).toEqual(['Раз', 'Два']);
      notes[0] = before;
      api.journal.updatePage = updatePage;
      await vi.advanceTimersByTimeAsync(5000);
      await save(message('Три'));
      expect(linesOf(notes)).toEqual(['Раз', 'Три']);
    });

    it('после выключения за журналом не следит', async () => {
      const { api, save, action } = setup();
      await save(message('Раз'));
      lag(api, 60_000);
      const saving = action.run({ message: message('Два') });
      await vi.advanceTimersByTimeAsync(100);
      stop();
      await vi.advanceTimersByTimeAsync(5000);
      await saving;
      const getNote = vi.spyOn(api.journal, 'getNote');
      await vi.advanceTimersByTimeAsync(5000);
      expect(getNote).not.toHaveBeenCalled();
    });

    it('новую запись второй раз не создаёт', async () => {
      const { api, save, notes, notices } = setup();
      const { createNote } = api.journal;
      const createSpy = vi.fn(async (note: Parameters<typeof createNote>[0]) => {
        setTimeout(() => void createNote(note), 7000);
        return { ok: true as const, noteId: 'note-1' };
      });
      api.journal.createNote = createSpy;
      await save(message('Раз'));
      const second = save(message('Два'));
      await vi.advanceTimersByTimeAsync(100);
      await second;
      expect(createSpy).toHaveBeenCalledTimes(1);
      expect(notices.at(-1)).toContain('Журнал ещё не обновился');
      await save(message('Два'));
      expect(linesOf(notes)).toEqual(['Раз', 'Два']);
    });
  });

  describe('сервер не ответил', () => {
    const silent = async () => ({ ok: false as const, reason: 'noResponse' });

    it('а строка в журнале появилась: значит, сохранилась', async () => {
      const { api, save, notes, notices } = setup();
      await save(message('Раз'));
      const { updatePage } = api.journal;
      api.journal.updatePage = async (...args) => {
        setTimeout(() => void updatePage(...args), 500);
        return silent();
      };
      await save(message('Два'));
      expect(notices.at(-1)).toContain('Сохранено в журнал');
      await save(message('Два'));
      expect(notices.at(-1)).toContain('Уже в журнале');
      expect(notes[0]!.pages[0]!.content!.match(/Два/g)).toHaveLength(1);
    });

    it('следующее сообщение не стирает то, о котором сервер промолчал', async () => {
      const { api, save, notes, notices } = setup();
      await save(message('Раз'));
      const { updatePage } = api.journal;
      // Сервер мог и записать: стол об этом не узнал.
      api.journal.updatePage = silent;
      await save(message('Два'));
      expect(notices.at(-1)).toContain('Неизвестно, сохранилось ли');
      api.journal.updatePage = updatePage;
      await save(message('Три'));
      expect(notes[0]!.pages[0]!.content).toMatch(/Раз[^]*Два[^]*Три/);
      await save(message('Два'));
      expect(notices.at(-1)).toContain('Уже в журнале');
    });

    it('такую же строку другого сообщения за сохранённую не принимает', async () => {
      const { api, save, notes, notices } = setup();
      await save(message('Да'));
      const { updatePage } = api.journal;
      api.journal.updatePage = silent;
      await save(message('Да', { id: 'второе' }));
      expect(notices.at(-1)).toContain('Неизвестно, сохранилось ли');
      api.journal.updatePage = updatePage;
      await save(message('Да', { id: 'второе' }));
      expect(notices.at(-1)).toContain('Сохранено в журнал');
      expect(notes[0]!.pages[0]!.content!.match(/Да/g)).toHaveLength(2);
    });

    it('новую запись вслепую второй раз не создаёт', async () => {
      const { api, save, notices } = setup();
      const createSpy = vi.fn(silent);
      api.journal.createNote = createSpy;
      await save(message('Раз'));
      await save(message('Два'));
      expect(createSpy).toHaveBeenCalledTimes(1);
      expect(notices.at(-1)).toContain('Журнал ещё не обновился');
      await vi.advanceTimersByTimeAsync(60_000);
      await save(message('Два'));
      expect(createSpy).toHaveBeenCalledTimes(2);
    });

    it('и строки нет: просит проверить и даёт повторить', async () => {
      const { api, save, notes, notices } = setup();
      await save(message('Раз'));
      const { updatePage } = api.journal;
      api.journal.updatePage = silent;
      await save(message('Два'));
      expect(notices.at(-1)).toContain('Неизвестно, сохранилось ли');
      api.journal.updatePage = updatePage;
      await save(message('Два'));
      expect(notes[0]!.pages[0]!.content!.match(/Два/g)).toHaveLength(1);
    });
  });

  it('строка из чёрточек не превращает текст в заголовок', async () => {
    const { save, notes } = setup();
    await save(message('<p>Итог</p><p>---</p><p>1. Меч</p>'));
    expect(notes[0]!.pages[0]!.content).toBe('**Бард**, 14:05: Итог  \n\\---  \n1\\. Меч');
  });

  it('не плодит записи, если VTTG теряет скрытую запись после правки', async () => {
    const { api, save, notes } = setup();
    const lost: typeof notes = [];
    const spare = { id: 'spare', title: 'Из чата', isHidden: true, authorId: USER_ID, pages: [] };
    const { updatePage } = api.journal;
    api.journal.updatePage = async (...args) => {
      const outcome = await updatePage(...args);
      setTimeout(() => lost.push(...notes.splice(0, 1)), 5);
      return outcome;
    };
    const requestNotes = () => setTimeout(() => notes.unshift(...lost.splice(0)), 20);
    vi.stubGlobal('__VTTHost', {
      '@/stores/journalStore': { useJournalStore: () => ({ requestNotes }) },
    });

    await save(message('Раз'));
    notes.push(spare);
    await save(message('Два'));
    await save(message('Три'));
    expect(notes).toHaveLength(2);
    expect(notes[0]!.pages[0]!.content).toMatch(/Раз[^]*Два[^]*Три/);
    vi.unstubAllGlobals();
  });

  it('не пишет в чужую и в открытую запись с тем же названием', async () => {
    const { save, notes } = setup();
    notes.push(
      { id: 'foreign', title: 'Из чата', isHidden: true, authorId: 'other', pages: [] },
      { id: 'public', title: 'Из чата', isHidden: false, authorId: USER_ID, pages: [] },
    );
    await save(message('Тайна'));
    expect(notes[0]!.pages).toEqual([]);
    expect(notes[1]!.pages).toEqual([]);
    expect(notes[2]).toMatchObject({ isHidden: true, authorId: USER_ID });
  });

  it('объясняет отказ', async () => {
    const { api, save, notices } = setup();
    api.journal.createNote = async () => ({ ok: false, reason: 'forbidden' });
    await save(message('Мельница'));
    expect(notices).toEqual([
      'Сообщение не сохранилось: Вашей роли нельзя создавать записи журнала',
    ]);
  });

  it('под бросками и пустыми сообщениями кнопки нет', () => {
    const { action } = setup();
    expect(action.isShown!(message('Мельница'))).toBe(true);
    expect(action.isShown!(message('1к20', { type: 'roll' }))).toBe(false);
    expect(action.isShown!(message('<p></p>'))).toBe(false);
  });

  it.each([
    'Да',
    '<p>Да</p>',
    '1 &lt; 2',
    '&lt;',
    '&nbsp;',
    '<p>&nbsp;&#8194;</p>',
    '&nbsp;а',
    '',
    ' \n ',
    '<br>',
    '<img alt="a > b">',
    "<img alt='>'>",
    '<style>p { color: red }</style>',
    '<script>1</script>Да',
  ])('быстрая проверка на пустоту согласна с разбором: %s', (html) => {
    expect(hasText(html)).toBe(toPlainText(html) !== '');
  });
});
