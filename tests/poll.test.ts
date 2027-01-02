// @vitest-environment happy-dom
import { mount, type VueWrapper } from '@vue/test-utils';
import { nextTick, shallowReactive } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { poll } from '../src/poll';
import * as pollMessage from '../src/poll/pollMessage';
import { createPollRoom, RESULT_DURATION, STALE_AFTER } from '../src/poll/pollRoom';
import { parseQuestion } from '../src/poll/question';
import type { ChatMessage } from '../src/shared/vttg';
import { createApi, USER_ID } from './fakeApi';

/** Список мастеров мира: вопрос не из него не показывается. */
const MASTERS = '["gm"]';

describe('разбор вопроса', () => {
  it.each([
    ['Куда идём? @ *Налево *Направо', 'Куда идём?', ['Налево', 'Направо']],
    ['Куда идём?@*Налево  *Направо', 'Куда идём?', ['Налево', 'Направо']],
    [
      'У моста: кого видит дозор? @ * Тролль\n* Великан',
      'У моста: кого видит дозор?',
      ['Тролль', 'Великан'],
    ],
    ['Сколько? @ *5*5 *a@b', 'Сколько?', ['5*5', 'a@b']],
    ['Крит на 19/20: берём', 'Крит на 19/20: берём', ['Да', 'Нет']],
    ['Отдыхаем?', 'Отдыхаем?', ['Да', 'Нет']],
  ])('%s', (input, text, options) => {
    expect(parseQuestion(input)).toEqual({ text, options });
  });

  it.each([
    '',
    '?',
    '@ *Налево *Направо',
    'Куда? @',
    'Куда? @ *Налево',
    'Куда? @ Налево Направо',
    'Куда? @ Налево *Направо *Прямо',
    'Куда? @ *Да *да',
    `Куда? @ *${'а'.repeat(61)} *б`,
    `Куда? @${' *я'.repeat(9)}`,
    'а'.repeat(201),
  ])('отклоняет «%s»', (input) => expect(parseQuestion(input)).toBeTypeOf('string'));
});

describe('голосование', () => {
  let stop = () => {};
  /** Слой сцены общий: неснятый вид рисовал бы и голосования следующих тестов. */
  const views: VueWrapper[] = [];
  beforeEach(() => {
    sessionStorage.clear();
    vi.useFakeTimers();
  });
  afterEach(() => {
    stop();
    views.splice(0).forEach((view) => view.unmount());
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  /** Вопрос другого мастера в том виде, в каком его получает участник. */
  const foreign = (id = 'poll-1', more: Partial<ChatMessage> = {}): ChatMessage => ({
    id,
    type: 'text',
    content: '',
    authorId: 'gm',
    timestamp: Date.now(),
    moduleData: {
      'wondersalmon-grimoire': { poll: { text: 'Куда?', options: ['Налево', 'Направо'] } },
    },
    ...more,
  });

  function setup({ isGM = false, history = [] as ChatMessage[] } = {}) {
    const fake = createApi({ masters: MASTERS }, { isGM });
    fake.messages.push(...history);
    stop = poll.start(fake.api);
    const view = mount(fake.slots.get('scene:overlay')!);
    views.push(view);
    const panel = () => document.querySelector('.qol-poll');
    const press = async (text: string) => {
      const buttons = [...document.querySelectorAll<HTMLButtonElement>('.qol-poll button')];
      buttons.find((it) => it.textContent?.trim() === text)!.click();
      await nextTick();
    };
    const publish = async (message: ChatMessage) => {
      const index = fake.messages.findIndex(({ id }) => id === message.id);
      if (index < 0) fake.messages.push(message);
      else fake.messages[index] = message;
      fake.emit(index < 0 ? 'chat:message' : 'chat:message-updated', message);
      await nextTick();
    };
    const ask = async (text: string) => {
      const error = fake.commands.get('выбор')!.run({ argumentsText: text });
      await nextTick();
      return error;
    };
    const vote = async (userId: string, option: unknown, pollId = 'message-1', key = userId) => {
      fake.receive('poll:vote', { pollId, userId, name: userId, option, key });
      await nextTick();
    };
    return { ...fake, view, panel, press, publish, ask, vote };
  }

  it('мастер спрашивает, считает голоса и подводит итог', async () => {
    const { ask, vote, panel, press, messages } = setup({ isGM: true });
    expect(await ask('Куда? @ *Налево *Направо')).toBeUndefined();
    await vote('Аня', 0);
    await vote('Боря', 0);
    await vote('Боря', 1);
    await vote('Вера', 1);
    expect(panel()!.textContent).toContain('Аня');
    expect(panel()!.textContent).toContain('Голосов: 3');
    await press('Закончить');
    expect(messages[0]!.followUps).toEqual([
      { kind: 'wondersalmon-grimoire:poll-result', payload: '[1,2]' },
    ]);
    expect(panel()!.querySelector('.qol-poll__option--best')!.textContent).toContain('Направо');
    vi.advanceTimersByTime(RESULT_DURATION);
    await nextTick();
    expect(panel()).toBeNull();
  });

  it.each([50, 100])('новое сообщение в мире с %i токенами разбирается один раз', async (size) => {
    const fake = createApi({ masters: MASTERS });
    const messages = shallowReactive(fake.messages);
    fake.api.chat.getMessages = () => messages;
    for (let i = 0; i < size; i++) {
      fake.addToken({ sceneId: 'scene', tokenId: `token-${i}` });
      messages.push({ id: `text-${i}`, type: 'text', content: 'Привет' });
    }
    const room = createPollRoom(fake.api, { userId: USER_ID, name: 'Игрок' });
    stop = room.stop;
    const refresh = vi.spyOn(messages, 'flatMap');
    const parse = vi.spyOn(pollMessage, 'readPoll');
    try {
      const question = foreign();
      messages.push(question);
      fake.emit('chat:message', question);
      await nextTick();

      expect(room.current.value?.id).toBe(question.id);
      expect({ updates: refresh.mock.calls.length, parses: parse.mock.calls.length }).toEqual({
        updates: 1,
        parses: 1,
      });
    } finally {
      refresh.mockRestore();
      parse.mockRestore();
    }
  });

  it('читает историю без хука, учитывает правку на месте и очистку чата', async () => {
    const fake = createApi({ masters: MASTERS });
    const messages = shallowReactive(fake.messages);
    fake.api.chat.getMessages = () => messages;
    const room = createPollRoom(fake.api, { userId: USER_ID, name: 'Игрок' });
    stop = room.stop;
    const question = foreign();
    messages.push(question);
    await nextTick();
    expect(room.current.value?.id).toBe(question.id);

    question.followUps = [{ kind: 'wondersalmon-grimoire:poll-result', payload: '[2,0]' }];
    fake.emit('chat:message-updated', { ...question });
    expect(room.current.value?.counts).toEqual([2, 0]);

    messages.length = 0;
    fake.emit('chat:cleared');
    expect(room.current.value).toBeNull();
  });

  it('вопрос не от мастера не показывает, пока его автор не станет мастером', async () => {
    const { publish, panel, change } = setup();
    await publish(foreign('poll-1', { authorId: 'bard' }));
    expect(panel()).toBeNull();
    change('masters', '["gm","bard"]');
    await nextTick();
    expect(panel()).not.toBeNull();
  });

  it.each([
    ['длинный вопрос', { text: 'а'.repeat(201), options: ['а', 'б'] }],
    ['длинный вариант', { text: 'Куда?', options: ['а'.repeat(61), 'б'] }],
    ['один вариант', { text: 'Куда?', options: ['а'] }],
    ['не вопрос', 'Куда?'],
  ])('чего команда не отправит, то не показывает: %s', async (_, question) => {
    const { publish, panel } = setup();
    const moduleData = { 'wondersalmon-grimoire': { poll: question } };
    await publish(foreign('poll-1', { moduleData: moduleData as ChatMessage['moduleData'] }));
    expect(panel()).toBeNull();
  });

  it('испорченный запомненный голос не показывает', () => {
    sessionStorage.setItem('wondersalmon-grimoire:vote:poll-1', '7');
    const { calls, panel } = setup({ history: [foreign()] });
    expect(panel()!.querySelector('[aria-pressed="true"]')).toBeNull();
    expect(calls).toEqual([]);
  });

  it('второе голосование ждёт конца первого', async () => {
    const { ask, press } = setup({ isGM: true });
    await ask('Куда? @ *Налево *Направо');
    expect(await ask('Ещё? Да / Нет')).toBe('Сначала закончите прошлое голосование');
    await press('Закончить');
    expect(await ask('Ещё? Да / Нет')).toBeUndefined();
  });

  it('не засчитывает негодные голоса', async () => {
    const { ask, vote, receive, panel } = setup({ isGM: true });
    await ask('Куда? @ *Налево *Направо');
    for (const option of [2, -1, 0.5, '0', null]) await vote('Аня', option);
    await vote('Аня', 0, 'другое');
    receive('poll:vote', null);
    expect(panel()!.textContent).toContain('Голосов: 0');
  });

  it('чужой голос с другим ключом не сменить, в том числе после перезагрузки автора', async () => {
    const first = setup({ isGM: true });
    await first.ask('Куда? @ *Налево *Направо');
    await first.vote('Аня', 0);
    await first.vote('Аня', 1, 'message-1', 'чужой');
    first.receive('poll:vote', { pollId: 'message-1', userId: 'Боря', name: 'Боря', option: 1 });
    expect(first.panel()!.textContent).toContain('Голосов: 1');
    expect(first.calls.at(-1)).toEqual([
      'socket.emit',
      'poll:refused',
      { pollId: 'message-1', key: 'чужой' },
      { to: ['Аня'] },
    ]);
    stop();
    views.splice(0).forEach((view) => view.unmount());

    const again = setup({ isGM: true, history: [foreign('message-1', { authorId: USER_ID })] });
    await again.vote('Аня', 1, 'message-1', 'чужой');
    expect(again.panel()!.textContent).toContain('Голосов: 0');
    await again.vote('Аня', 0);
    await again.press('Закончить');
    expect(again.messages[0]!.followUps![0]!.payload).toBe('[1,0]');
    expect(sessionStorage).toHaveLength(0);
  });

  it('участник узнаёт, что голос не засчитан, а чужому отказу не верит', async () => {
    const { publish, press, calls, receive, notices, panel } = setup();
    await publish(foreign());
    await press('Налево');
    const { key } = calls.at(-1)![2] as { key: string };
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    receive('poll:refused', { pollId: 'poll-1', key: 'чужой' });
    expect(notices).toEqual([]);
    receive('poll:refused', { pollId: 'poll-1', key });
    await nextTick();
    expect(notices[0]).toContain('Голос не засчитан');
    expect(sessionStorage.getItem('wondersalmon-grimoire:vote:poll-1')).toBeNull();
    expect(panel()!.querySelector('[aria-pressed="true"]')).toBeNull();
  });

  it('участник голосует, меняет голос и присылает его снова по просьбе', async () => {
    const { publish, press, calls, receive } = setup();
    await publish(foreign());
    await press('Налево');
    await press('Направо');
    receive('poll:ask', { pollId: 'poll-1' });
    receive('poll:ask', { pollId: 'другое' });
    const sent = calls.filter(([, eventName]) => eventName === 'poll:vote');
    expect(sent.map(([, , payload]) => (payload as { option: number }).option)).toEqual([0, 1, 1]);
    expect(sent[0]![2]).toMatchObject({ pollId: 'poll-1', userId: USER_ID });
    expect(sent[0]![3]).toEqual({ to: ['gm'] });
  });

  it('вошедший позже видит идущее голосование и свой прежний голос', async () => {
    const first = setup({ history: [foreign()] });
    await first.press('Направо');
    stop();
    views.splice(0).forEach((view) => view.unmount());
    const { panel, calls } = setup({ history: [foreign()] });
    const keyOf = (all: typeof calls) => (all.at(-1)![2] as { key: string }).key;
    expect(keyOf(calls)).toBe(keyOf(first.calls));
    expect(panel()!.querySelector('[aria-pressed="true"]')!.textContent).toContain('Направо');
    // Мастер мог перезагрузиться раньше и спросить до нас.
    expect(calls.map(([, eventName]) => eventName)).toEqual(['poll:vote']);
  });

  it('оконченное показывает только тем, у кого оно было на экране', async () => {
    const followUps = [{ kind: 'wondersalmon-grimoire:poll-result', payload: '[2,0]' }];
    const { panel, publish } = setup({ history: [foreign('старое', { followUps })] });
    expect(panel()).toBeNull();
    await publish(foreign());
    await publish(foreign('poll-1', { followUps }));
    expect(panel()!.querySelector('.qol-poll__option--best')!.textContent).toContain('Налево');
  });

  it('мастер после перезагрузки просит голоса заново', () => {
    const { calls } = setup({ isGM: true, history: [foreign('message-1', { authorId: USER_ID })] });
    expect(calls).toContainEqual(['socket.emit', 'poll:ask', { pollId: 'message-1' }]);
  });

  it('чужое голосование не мешает мастеру начать своё', async () => {
    const { ask, panel } = setup({ isGM: true, history: [foreign()] });
    expect(await ask('Ещё? Да / Нет')).toBeUndefined();
    expect(panel()!.textContent).toContain('Ещё?');
  });

  it('итог не уступает экран старому голосованию, а новому уступает', async () => {
    const followUps = [{ kind: 'wondersalmon-grimoire:poll-result', payload: '[2,0]' }];
    const named = (id: string, text: string, more = {}) =>
      foreign(id, {
        moduleData: { 'wondersalmon-grimoire': { poll: { text, options: ['а', 'б'] } } },
        ...more,
      });
    const { panel, publish } = setup({ history: [named('1', 'Старое')] });
    await publish(named('2', 'Второе'));
    await publish(named('2', 'Второе', { followUps }));
    expect(panel()!.textContent).toContain('Второе');
    vi.advanceTimersByTime(RESULT_DURATION);
    await nextTick();
    expect(panel()!.textContent).toContain('Старое');
    await publish(named('1', 'Старое', { followUps }));
    await publish(named('3', 'Третье'));
    expect(panel()!.textContent).toContain('Третье');
  });

  it('второй щелчок по «Закончить» итог не повторяет', async () => {
    const { ask, press, api } = setup({ isGM: true });
    await ask('Куда? @ *Налево *Направо');
    // Сервер отвечает не сразу.
    const append = vi.fn(() => true);
    api.chat.appendToMessage = append;
    await press('Закончить');
    await press('Закончить');
    expect(append).toHaveBeenCalledTimes(1);
  });

  it('брошенное чужое голосование со временем не показывает', () => {
    const history = [foreign('poll-1', { timestamp: Date.now() - STALE_AFTER - 1 })];
    expect(setup({ history }).panel()).toBeNull();
  });

  const isCollapsed = () => document.querySelector('.qol-poll--collapsed') !== null;
  const collapse = async () => {
    document.querySelector<HTMLButtonElement>('.qol-poll [title="Свернуть"]')!.click();
    await nextTick();
  };

  it('свёрнутый вопрос ждёт плашкой и после перезагрузки, на него можно ответить', async () => {
    const { publish } = setup();
    await publish(foreign());
    await collapse();
    expect(isCollapsed()).toBe(true);
    stop();
    views.splice(0).forEach((view) => view.unmount());
    const { press, calls } = setup({ history: [foreign()] });
    expect(isCollapsed()).toBe(true);
    document.querySelector<HTMLButtonElement>('.qol-poll--collapsed')!.click();
    await nextTick();
    expect(isCollapsed()).toBe(false);
    await press('Направо');
    expect(calls.at(-1)).toMatchObject(['socket.emit', 'poll:vote', { option: 1 }, { to: ['gm'] }]);
  });

  it('новый вопрос важнее свёрнутого, а итог свёрнутого на экран не лезет', async () => {
    const { panel, publish, messages, emit } = setup();
    await publish(foreign());
    await collapse();
    await publish(foreign('poll-2'));
    expect(isCollapsed()).toBe(false);
    messages.pop();
    emit('chat:message-deleted', 'poll-2');
    await nextTick();
    expect(isCollapsed()).toBe(true);
    messages.pop();
    emit('chat:message-deleted', 'poll-1');
    await nextTick();
    expect(panel()).toBeNull();
  });

  it('команда есть только у мастера, выключение всё снимает', () => {
    const { commands, hooks, slots } = setup();
    expect(commands.size).toBe(0);
    stop();
    expect([hooks.size, slots.size]).toEqual([0, 0]);
  });
});
