// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RESTORE_DELAY } from '../src/tongues/draft';
import { garble } from '../src/tongues/garble';
import { startTongues } from '../src/tongues/speech';
import type { OutgoingMessage, SettingValue } from '../src/shared/vttg';
import { createApi, USER_ID } from './fakeApi';

const COMMON = { id: 'common', label: 'Общий' };
const ELVISH = { id: 'elvish', label: 'Эльфийский' };
const DWARVISH = { id: 'dwarvish', label: 'Дварфийский' };

let stop = () => {};
afterEach(() => {
  stop();
  vi.restoreAllMocks();
});

const typed = (content: string, more: Partial<OutgoingMessage> = {}): OutgoingMessage => ({
  content,
  type: 'text',
  source: 'input',
  ...more,
});

function setup({ isGM = false, settings = {} as Record<string, SettingValue>, own = false } = {}) {
  const fake = createApi(settings, { isGM });
  if (!own) {
    fake.languages.all = [COMMON, ELVISH, DWARVISH];
    fake.languages.known = { bard: [COMMON, ELVISH], ranger: [ELVISH], goblin: [DWARVISH] };
  }
  fake.entities.push(
    { id: 'bard', name: 'Бард', entityType: 'actor', ownerIds: [USER_ID] },
    { id: 'ranger', name: 'Следопыт', entityType: 'actor', ownerIds: ['friend'] },
    { id: 'goblin', name: 'Гоблин', entityType: 'actor', ownerIds: [] },
  );
  stop = startTongues(fake.api);
  const speak = (language: string) =>
    fake.commands.get('язык')!.run({ argumentsText: language });
  const send = (message: OutgoingMessage) => fake.emit('preSend:chat', message)[0];
  return { ...fake, speak, send };
}

describe('руны вместо речи', () => {
  it('сохраняет длину слов и знаки, но не сами слова', () => {
    const speech = garble('Встречаемся у мельницы, в 9!', 'elvish');
    expect(speech).toMatch(/^[ᚠ-ᛥ]{11} [ᚠ-ᛥ] [ᚠ-ᛥ]{8}, [ᚠ-ᛥ] [ᚠ-ᛥ]!$/);
  });

  it('повторяется на одном языке и отличается на другом', () => {
    expect(garble('старая мельница', 'elvish')).toBe(garble('старая мельница', 'elvish'));
    expect(garble('старая мельница', 'elvish')).not.toBe(garble('старая мельница', 'dwarvish'));
  });

  it('не пропускает настоящий текст через разметку', () => {
    const speech = garble('<p title="Мельница">Иди <b>туда</b></p><img alt="Мельница">', 'elvish');
    expect(speech).not.toMatch(/Мельница|туда|[<>]/);
    expect(garble('<img alt="Мельница">', 'elvish')).toBe('…');
    expect(garble('Там 🔥👨‍👩‍👧❤️!', 'elvish')).toMatch(/^[ᚠ-ᛥ]+ [ᚠ-ᛥ]+!$/u);
  });
});

describe('языки', () => {
  it('без выбранного языка сообщение не трогает', () => {
    expect(setup().send(typed('Привет'))).toBeUndefined();
  });

  it('настоящий текст получают только те, кто знает язык', () => {
    const { speak, send } = setup();
    expect(speak('эльф')).toBeUndefined();
    const sent = send(typed('У мельницы')) as OutgoingMessage;
    expect(sent.content).toBe('У мельницы <em><em><em>Эльфийский</em></em></em>');
    expect(sent.restrictedContent!.userIds.sort()).toEqual(['friend', USER_ID]);
    expect(sent.restrictedContent!.fallbackContent).toMatch(/ <em><em><em>Незнакомый язык<\/em><\/em><\/em>$/);
    expect(sent.restrictedContent!.fallbackContent).not.toMatch(/мельниц|Эльф/i);
  });

  it('броски, карточки и сообщения модулей не трогает', () => {
    const { speak, send } = setup();
    speak('Эльфийский');
    expect(send(typed('1к20', { type: 'roll' }))).toBeUndefined();
    expect(send(typed('Глава первая', { source: 'api' }))).toBeUndefined();
    const restrictedContent = { userIds: [], fallbackContent: '…' };
    expect(send(typed('Тайна', { restrictedContent }))).toBeUndefined();
  });

  it('возвращает обычную речь пустой командой', () => {
    const { speak, send } = setup();
    speak('Эльфийский');
    speak('');
    expect(send(typed('Привет'))).toBeUndefined();
  });

  it('игрок говорит только на языках своих персонажей, мастер — на любых', () => {
    expect(setup().speak('дварф')).toBe('Можно говорить на языках: Общий, Эльфийский');
    stop();
    expect(setup({ isGM: true }).speak('дварф')).toBeUndefined();
  });

  it('мастер за персонажа говорит на его языках, а от себя — на любых', () => {
    const { speak, send, emit, notices } = setup({ isGM: true });
    speak('Эльфийский');
    emit('render:actor-sheet', 'goblin');
    expect(notices.at(-1)).toMatch(/^Дальше — обычная речь/);
    expect(send(typed('Тайна', { actingEntityId: 'goblin' }))).toBe(false);
    expect(notices.at(-1)).toContain('Отправите ещё раз — прочитают все');
    expect(send(typed('Привет', { actingEntityId: 'goblin' }))).toBeUndefined();
    expect(speak('эльф')).toBe('Можно говорить на языках: Дварфийский');

    emit('token:selected', 'scene', []);
    expect(speak('эльф')).toBeUndefined();
  });

  it('говорящего узнаёт по токену', () => {
    const { addToken, emit, speak } = setup({ isGM: true });
    addToken({ sceneId: 'scene', tokenId: 'token' }, { x: 0, y: 0, actorId: 'goblin' });
    emit('token:selected', 'scene', ['token']);
    expect(speak('эльф')).toBe('Можно говорить на языках: Дварфийский');
  });

  it('если догадка о говорящем не сошлась с сообщением, не отправляет', () => {
    const { speak, send, notices } = setup({ isGM: true });
    speak('Эльфийский');
    expect(send(typed('Тайна', { actingEntityId: 'goblin' }))).toBe(false);
    expect(notices.at(-1)).toMatch(/^Сообщение не ушло/);
  });

  describe('текст, который не ушёл', () => {
    const wait = () => new Promise((resolve) => setTimeout(resolve, RESTORE_DELAY + 10));

    /** Поле чата VTTG: после отправки оно пустое, даже если её отменили. */
    async function hold(typedSince = '') {
      const { slots, speak, send, notices } = setup({ isGM: true });
      const composer = document.body.appendChild(document.createElement('div'));
      const editor = composer.appendChild(document.createElement('div'));
      editor.setAttribute('contenteditable', 'true');
      editor.tabIndex = 0;
      editor.textContent = typedSince;
      const actions = composer.appendChild(document.createElement('div'));
      const picker = mount(slots.get('chat:composer-actions')!, { attachTo: actions });
      document.execCommand = (command, _hasUi, text) => {
        editor.textContent += command === 'insertLineBreak' ? '\n' : (text ?? '');
        return true;
      };
      speak('Эльфийский');
      send(typed('Тайна: a&lt;b &amp; c<br>вторая', { actingEntityId: 'goblin' }));
      await wait();
      const text = editor.textContent;
      picker.unmount();
      composer.remove();
      return { text, notices };
    }

    it('возвращается в поле', async () => {
      const { text, notices } = await hold();
      expect(text).toBe('Тайна: a<b & c\nвторая');
      expect(notices.at(-1)).toMatch(/^Сообщение не ушло/);
    });

    it('не затирает то, что человек уже набирает', async () => {
      const { text, notices } = await hold('Другое');
      expect(text).toBe('Другое');
      expect(notices.at(-1)).toMatch(/^Текст сообщения.*Тайна/s);
    });

    it('не пропадает, если функцию тут же выключили', () => {
      const { speak, send, notices } = setup({ isGM: true });
      speak('Эльфийский');
      send(typed('Тайна', { actingEntityId: 'goblin' }));
      stop();
      expect(notices.at(-1)).toMatch(/^Текст сообщения.*Тайна/s);
    });

    it('показывается отдельно, если поля нет', async () => {
      const { speak, send, notices } = setup({ isGM: true });
      speak('Эльфийский');
      send(typed('Тайна', { actingEntityId: 'goblin' }));
      await wait();
      expect(notices.at(-1)).toMatch(/^Текст сообщения.*Тайна/s);
    });
  });

  it('игрок с двумя персонажами сначала выбирает, за кого говорит', async () => {
    const { entities, slots, emit, speak } = setup();
    entities.find(({ id }) => id === 'ranger')!.ownerIds = [USER_ID];
    emit('actor:updated', entities[0]!);
    const picker = mount(slots.get('chat:composer-actions')!);
    const options = () => picker.findAll('option').map((option) => option.text());
    expect(options()).toEqual(['Обычная речь', 'Щёлкните по токену персонажа, за которого говорите']);
    expect(speak('эльф')).toMatch(/^Щёлкните/);
    emit('render:actor-sheet', 'ranger');
    await nextTick();
    expect(options()).toEqual(['Обычная речь', 'Эльфийский']);
    // Чужой лист говорящего не меняет на чужие языки.
    emit('render:actor-sheet', 'goblin');
    await nextTick();
    expect(options()).not.toContain('Дварфийский');
    picker.unmount();
  });

  it('игрок верит списку мастера: чужих персонажей он может не видеть', () => {
    const listeners = JSON.stringify({
      users: [USER_ID, 'friend', 'hidden'],
      languages: { elvish: '012' },
    });
    const { speak, send, receive } = setup({ settings: { listeners } });
    speak('Эльфийский');
    // Сокетом список мог бы прислать любой игрок.
    receive('listeners', { elvish: ['spy'] });
    const sent = send(typed('У мельницы')) as OutgoingMessage;
    expect(sent.restrictedContent!.userIds).toEqual([USER_ID, 'friend', 'hidden']);
  });

  it('мастер сохраняет список, только когда он изменился', async () => {
    const { receive, calls, languages } = setup({ isGM: true });
    const saved = { users: ['friend', USER_ID], languages: { common: '1', elvish: '01' } };
    expect(calls).toEqual([['settings.set', 'listeners', JSON.stringify(saved)]]);
    receive('listeners:ask', null);
    expect(calls).toHaveLength(1);
    languages.known.ranger = [];
    receive('listeners:ask', null);
    expect(calls).toHaveLength(2);
  });

  it.each([
    ['функцию выключили', { tongues: false }, 1],
    ['выключили весь раздел', { table: false, tongues: true }, 1],
    ['участник вышел из мира', { table: true, tongues: true }, 0],
  ])('предупреждает о выбранном языке, только если функцию выключил мастер: %s', (_, settings, count) => {
    const { speak, notices } = setup({ settings });
    speak('эльф');
    stop();
    const warnings = notices.filter((text) => String(text).includes('Дальше — обычная речь'));
    expect(warnings).toHaveLength(count);
  });

  it('предупреждает и того, чей язык сбросился, а сообщения он ещё не отправил', () => {
    const { speak, emit, notices } = setup({ isGM: true, settings: { tongues: false } });
    speak('Эльфийский');
    emit('render:actor-sheet', 'goblin');
    stop();
    expect(notices.at(-1)).toMatch(/Мастер выключил языки/);
  });

  /** Стол, где каждый из участников знает все языки. */
  async function publish(userCount: number, languageCount: number, before = '') {
    const fake = createApi({ listeners: before }, { isGM: true });
    const all = Array.from({ length: languageCount }, (_, index) => ({
      id: `language-${String(index).padStart(2, '0')}`,
      label: `Язык ${index}`,
    }));
    fake.languages.all = all;
    for (let index = 0; index < userCount; index += 1) {
      const id = `actor-${index}`;
      fake.languages.known[id] = all;
      const ownerIds = [`user-17980368362${String(index).padStart(2, '0')}`];
      fake.entities.push({ id, name: id, entityType: 'actor', ownerIds });
    }
    stop = startTongues(fake.api);
    await flushPromises();
    stop();
    const saved = String(fake.api.settings.get('listeners'));
    // Дальше — игрок: он верит только сохранённому списку.
    const player = createApi({ listeners: saved }, { isGM: false });
    player.languages.all = all;
    player.languages.known.hero = all;
    player.entities.push({ id: 'hero', name: 'Герой', entityType: 'actor', ownerIds: [USER_ID] });
    stop = startTongues(player.api);
    const whoReads = (label: string) => {
      player.commands.get('язык')!.run({ argumentsText: label });
      const sent = player.emit('preSend:chat', typed('Тайна'))[0] as OutgoingMessage;
      return sent.restrictedContent!.userIds;
    };
    return { saved, whoReads, notices: fake.notices };
  }

  it('список большого стола помещается в настройку', async () => {
    const { saved, whoReads, notices } = await publish(8, 10);
    expect(saved.length).toBeLessThan(500);
    expect(notices).toEqual([]);
    expect(whoReads('Язык 9')).toHaveLength(8);
  });

  it('язык, который не поместился, не раскрывает, а мастера предупреждает', async () => {
    const { saved, whoReads, notices } = await publish(8, 40);
    expect(saved.length).toBeLessThan(500);
    expect(whoReads('Язык 0')).toHaveLength(8);
    expect(whoReads('Язык 39')).toEqual([]);
    expect(notices).toEqual([expect.stringMatching(/не поместился.*Язык 39/s)]);

    // Мастер зашёл снова: список прежний, но предупредить всё равно нужно.
    stop();
    const again = await publish(8, 40, saved);
    expect(again.saved).toBe(saved);
    expect(again.notices).toHaveLength(1);
  });

  it('если участников слишком много, список пуст, но читается', async () => {
    const { saved, whoReads } = await publish(60, 3);
    expect(saved.length).toBeLessThan(500);
    expect(whoReads('Язык 0')).toEqual([]);
  });

  it.each(['{"elvish":["spy"]}', '{"users":["spy"],"lang', '[]', 'null'])(
    'испорченному списку не верит: %s',
    (listeners) => {
      const { speak, send } = setup({ settings: { listeners } });
      speak('Эльфийский');
      const sent = send(typed('У мельницы')) as OutgoingMessage;
      expect(sent.restrictedContent!.userIds.sort()).toEqual(['friend', USER_ID]);
    },
  );

  it('говорит мастеру, что список не сохранился', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { api, languages, receive, notices } = setup({ isGM: true });
    await flushPromises();
    api.settings.set = () => Promise.reject(new Error('Нет связи'));
    languages.known.ranger = [];
    receive('listeners:ask', null);
    await flushPromises();
    expect(notices).toEqual([expect.stringContaining('Не удалось сохранить, кто знает языки')]);
  });

  it('без выбранного языка о выключении не предупреждает', () => {
    const { notices } = setup({ settings: { tongues: false } });
    stop();
    expect(notices).toEqual([]);
  });

  it('игрок не просит список на каждое изменение персонажа', () => {
    const { emit, calls, entities } = setup();
    calls.length = 0;
    emit('actor:updated', entities[0]!);
    expect(calls).toEqual([]);
  });

  it('при сбое не отправляет открытый текст', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { api, speak, send, notices } = setup();
    speak('Эльфийский');
    api.system.getEntityLanguages = () => {
      throw new Error('Сбой');
    };
    expect(send(typed('У мельницы'))).toBe(false);
    expect(notices).toHaveLength(1);
  });

  it('забытый язык отменяет отправку, а не открывает текст', () => {
    const { languages, speak, send, notices } = setup();
    speak('Эльфийский');
    languages.known = { bard: [COMMON] };
    expect(send(typed('У мельницы'))).toBe(false);
    expect(notices).toEqual([expect.stringContaining('Отправите ещё раз — прочитают все')]);
    expect(send(typed('Привет'))).toBeUndefined();
  });

  it('список у поля ввода выбирает язык', async () => {
    const { slots, send } = setup();
    const picker = mount(slots.get('chat:composer-actions')!);
    const options = picker.findAll('option').map((option) => option.text());
    expect(options).toEqual(['Обычная речь', 'Общий', 'Эльфийский']);
    await picker.get('select').setValue('elvish');
    expect(send(typed('Привет'))).toMatchObject({ content: 'Привет <em><em><em>Эльфийский</em></em></em>' });
    picker.unmount();
  });

  it('вместе с функцией закрывает окно языков персонажа', async () => {
    const fake = setup({ isGM: true, own: true, settings: { languages: 'Эльфийский' } });
    await fake.menu.get('languages')!.onSelect({ entityId: 'ranger' });
    expect(fake.modals.size).toBe(1);
    stop();
    expect(fake.modals.size).toBe(0);
  });

  it('если система языков не знает, хватает списка мастера', async () => {
    const settings = { languages: 'Эльфийский, Тайный знак, эльфийский' };
    const fake = setup({ isGM: true, own: true, settings });
    const item = fake.menu.get('languages')!;
    expect(item.isVisible!({ entityId: 'ranger' })).toBe(true);
    await item.onSelect({ entityId: 'ranger' });

    const { component, props } = fake.modals.get('modal')!;
    const form = mount(component, { props });
    expect(form.findAll('input')).toHaveLength(2);
    await form.findAll('input')[1]!.setValue(true);
    await form.get('form').trigger('submit');
    await flushPromises();
    await nextTick();
    expect(fake.modals.size).toBe(0);

    fake.speak('тайный');
    const sent = fake.send(typed('Засада')) as OutgoingMessage;
    expect(sent.restrictedContent!.userIds).toEqual(['friend']);
    form.unmount();
  });
});
