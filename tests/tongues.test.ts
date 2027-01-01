// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PUBLISH_DELAY } from '../src/tongues/listeners';
import LanguagePicker from '../src/tongues/LanguagePicker.vue';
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

/** Выбирает язык, как кнопка у поля чата. Возвращает, что видно вместо него, если его нет. */
function pickLanguage({ slots }: Pick<ReturnType<typeof createApi>, 'slots'>, name: string) {
  const { render } = slots.get('chat:composer-actions') as {
    render: (props: object) => { props: InstanceType<typeof LanguagePicker>['$props'] };
  };
  render({}).props.onOpen();
  const { languages, hint, onPick } = render({}).props;
  const found = languages.find(({ label }) => label.toLowerCase().startsWith(name.toLowerCase()));
  if (name && !found) return hint ?? languages.map(({ label }) => label).join(', ');
  onPick(name ? found!.id : null);
  return undefined;
}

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
  const speak = (language: string) => pickLanguage(fake, language);
  const send = (message: OutgoingMessage) => fake.emit('preSend:chat', message)[0];
  return { ...fake, speak, send };
}

describe('руны вместо речи', () => {
  const RUNES_ONLY = /^[ᚠ-ᛥ]+(,? [ᚠ-ᛥ]+)*[.!?]$/;
  const countRunes = (speech: string) => speech.match(/[ᚠ-ᛥ]/g)!.length;

  it('оставляет только руны, а тон в конце сохраняет', () => {
    expect(garble('Встречаемся у мельницы, в 9!')).toMatch(RUNES_ONLY);
    expect(garble('Встречаемся у мельницы, в 9!')).toMatch(/!$/);
    expect(garble('Придёшь?')).toMatch(/\?$/);
    expect(garble('Приду')).toMatch(/\.$/);
  });

  it('одну и ту же фразу каждый раз пишет по-новому', () => {
    const versions = Array.from({ length: 20 }, () => garble('старая мельница у старой дороги'));
    expect(new Set(versions).size).toBe(20);
    const wordCounts = versions.map((speech) => speech.split(' ').length);
    expect(new Set(wordCounts).size).toBeGreaterThan(1);
  });

  it('повтор в речи не виден в рунах', () => {
    const words = garble('мельница '.repeat(40))
      .split(/[ ,.]+/)
      .filter(({ length }) => length > 4);
    expect(new Set(words).size).toBe(words.length);
  });

  it('длина похожа на настоящую, но «да» не отличить от «нет»', () => {
    const long = countRunes(garble('а'.repeat(200)));
    expect(long).toBeGreaterThanOrEqual(140);
    expect(long).toBeLessThanOrEqual(263);
    for (const word of ['Да', 'Нет']) {
      expect(countRunes(garble(word))).toBeGreaterThanOrEqual(4);
      expect(countRunes(garble(word))).toBeLessThanOrEqual(7);
    }
  });

  it('помещается в предел VTTG', () => {
    expect(garble('а'.repeat(20000)).length).toBeLessThanOrEqual(9000);
  });

  it('не пропускает настоящий текст через разметку', () => {
    expect(garble('<p title="Мельница">Иди <b>туда</b></p><img alt="Мельница">')).toMatch(
      RUNES_ONLY,
    );
    expect(garble('<img alt="Мельница">')).toBe('…');
    expect(garble('?!')).toBe('…');
    expect(garble('Там 🔥👨‍👩‍👧❤️!')).toMatch(RUNES_ONLY);
  });
});

/** Всё, что написано в открытом списке языков. */
const listOptions = (): string[] =>
  [...document.querySelectorAll('.qol-tongues-list__scroll > *')].map((it) =>
    it.textContent.trim(),
  );

describe('выбор языка у поля чата', () => {
  const languages = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ id: `id-${index}`, label: `Язык ${index}` }));

  async function open(count: number) {
    const { slots, ...fake } = setup({ isGM: true });
    fake.languages.all = languages(count);
    const picker = mount(slots.get('chat:composer-actions')!, { attachTo: document.body });
    const toggle = picker.get('.qol-tongues__toggle');
    await toggle.trigger('click');
    const press = async (label: string) => {
      const items = [...document.querySelectorAll<HTMLElement>('.qol-tongues-list__item')];
      items.find((it) => it.textContent.trim() === label)!.click();
      await nextTick();
    };
    const type = async (text: string) => {
      const input = document.querySelector<HTMLInputElement>('.qol-tongues-list__search')!;
      input.value = text;
      input.dispatchEvent(new Event('input'));
      await nextTick();
      return input;
    };
    const isOpen = () => document.querySelector('.qol-tongues-list') !== null;
    return { ...fake, picker, toggle, press, type, isOpen };
  }
  afterEach(() => document.body.replaceChildren());

  it('отодвигает поле чата под строку языка и возвращает его на место', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(24);
    const field = document.body.appendChild(document.createElement('div'));
    field.className = 'chat-input-root';
    const props = {
      languages: languages(3),
      hint: null,
      selectedId: 'id-1',
      recentIds: [],
      onOpen() {},
      onPick() {},
    };
    const picker = mount(LanguagePicker, { attachTo: field, props });
    const margin = async () => {
      await nextTick();
      await nextTick();
      return field.style.marginTop;
    };
    expect(await margin()).toBe('8px');
    await picker.setProps({ selectedId: null });
    expect(await margin()).toBe('');
    await picker.setProps({ selectedId: 'id-1' });
    expect(await margin()).toBe('8px');
    // Языков в мире не осталось: кнопка пропадает вместе со строкой.
    await picker.setProps({ languages: [], selectedId: null });
    expect(await margin()).toBe('');
    await picker.setProps(props);
    expect(await margin()).toBe('8px');
    picker.unmount();
    expect(field.style.marginTop).toBe('');
    vi.restoreAllMocks();
  });

  it('короткий список показывает целиком, без поиска', async () => {
    const { picker, press, send, isOpen } = await open(3);
    expect(document.querySelector('.qol-tongues-list__search')).toBeNull();
    expect(listOptions()).toEqual(['Обычная речь', 'Язык 0', 'Язык 1', 'Язык 2']);
    await press('Язык 1');
    expect(isOpen()).toBe(false);
    expect(picker.get('.qol-tongues__current').text()).toBe('Язык: Язык 1');
    expect((send(typed('Тайна')) as OutgoingMessage).content).toContain('Язык 1');
    await picker.get('.qol-tongues__reset').trigger('click');
    expect(picker.find('.qol-tongues__badge').exists()).toBe(false);
    expect(send(typed('Привет'))).toBeUndefined();
    picker.unmount();
  });

  it('находит язык и по внутреннему имени', async () => {
    const { picker, type } = await open(12);
    await type('id-7');
    expect(listOptions()).toContain('Язык 7');
    expect(listOptions()).not.toContain('Язык 8');
    picker.unmount();
  });

  it('в длинном есть недавние и поиск, Enter берёт первый найденный', async () => {
    const { picker, toggle, press, type, isOpen } = await open(12);
    for (const label of ['Язык 1', 'Язык 2', 'Язык 3', 'Язык 4']) {
      await press(label);
      await toggle.trigger('click');
    }
    expect(listOptions().slice(0, 6)).toEqual([
      'Обычная речь',
      'Недавние',
      'Язык 4',
      'Язык 3',
      'Язык 2',
      'Все',
    ]);
    await type('нет такого');
    expect(listOptions()).toEqual(['Такого языка нет']);
    const input = await type('ЯЗЫК 11');
    expect(listOptions()).toEqual(['Язык 11']);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await nextTick();
    expect(isOpen()).toBe(false);
    expect(picker.get('.qol-tongues__current').text()).toBe('Язык: Язык 11');
    picker.unmount();
  });

  it('закрывается по Escape и по щелчку мимо, язык не меняет', async () => {
    const { picker, toggle, isOpen } = await open(3);
    // Фокус мог уйти из списка, а до сцены Escape дойти не должен.
    const reachScene = vi.fn();
    document.body.addEventListener('keydown', reachScene);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    document.body.removeEventListener('keydown', reachScene);
    expect(reachScene).not.toHaveBeenCalled();
    await nextTick();
    expect(isOpen()).toBe(false);
    await toggle.trigger('click');
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await nextTick();
    expect(isOpen()).toBe(false);
    expect(picker.find('.qol-tongues__badge').exists()).toBe(false);
    picker.unmount();
  });
});

describe('языки', () => {
  it('без выбранного языка сообщение не трогает', () => {
    expect(setup().send(typed('Привет'))).toBeUndefined();
  });

  /** Список, который собрал мастер. */
  const listeners = JSON.stringify({ users: ['friend', USER_ID], languages: { elvish: '01' } });

  it('настоящий текст получают только те, кто знает язык', () => {
    const { speak, send } = setup({ settings: { listeners } });
    expect(speak('эльф')).toBeUndefined();
    const sent = send(typed('У мельницы')) as OutgoingMessage;
    expect(sent.content).toBe('У мельницы <em><em><em>Эльфийский</em></em></em>');
    expect(sent.restrictedContent!.userIds.sort()).toEqual(['friend', USER_ID]);
    expect(sent.restrictedContent!.fallbackContent).toMatch(
      / <em><em><em>Незнакомый язык<\/em><\/em><\/em>$/,
    );
    expect(sent.restrictedContent!.fallbackContent).not.toMatch(/мельниц|Эльф/i);
  });

  it('команд чата не занимает', () => {
    expect([...setup().commands.keys()]).toEqual([]);
  });

  it('броски, карточки и сообщения модулей не трогает', () => {
    const { speak, send } = setup();
    speak('Эльфийский');
    expect(send(typed('1к20', { type: 'roll' }))).toBeUndefined();
    expect(send(typed('Глава первая', { source: 'api' }))).toBeUndefined();
    const restrictedContent = { userIds: [], fallbackContent: '…' };
    expect(send(typed('Тайна', { restrictedContent }))).toBeUndefined();
  });

  it('возвращает обычную речь', () => {
    const { speak, send } = setup();
    speak('Эльфийский');
    speak('');
    expect(send(typed('Привет'))).toBeUndefined();
  });

  it('игрок говорит только на языках своих персонажей, мастер — на любых', () => {
    expect(setup().speak('дварф')).toBe('Общий, Эльфийский');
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
    expect(speak('эльф')).toBe('Дварфийский');

    emit('token:selected', 'scene', []);
    expect(speak('эльф')).toBeUndefined();
  });

  it('говорящего узнаёт по токену', () => {
    const { addToken, emit, speak } = setup({ isGM: true });
    addToken({ sceneId: 'scene', tokenId: 'token' }, { x: 0, y: 0, actorId: 'goblin' });
    emit('token:selected', 'scene', ['token']);
    expect(speak('эльф')).toBe('Дварфийский');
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
    const picker = mount(slots.get('chat:composer-actions')!, { attachTo: document.body });
    const options = () => listOptions();
    await picker.get('.qol-tongues__toggle').trigger('click');
    expect(options()).toEqual([
      'Обычная речь',
      'Щёлкните по токену персонажа, за которого говорите',
    ]);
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
    const shared = JSON.stringify({
      users: [USER_ID, 'friend', 'hidden'],
      languages: { elvish: '012' },
    });
    const { speak, send, receive } = setup({ settings: { listeners: shared } });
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
    await vi.waitFor(() => expect(calls).toHaveLength(2));
  });

  it('первую перемену у персонажей мастер сохраняет сразу, остальные одним разом', async () => {
    vi.useFakeTimers();
    const { emit, calls, languages } = setup({ isGM: true });
    const count = calls.length;
    const change = (known: typeof languages.all) => {
      languages.known.ranger = known;
      emit('actor:updated', {} as never);
    };
    // Первая перемена уходит сразу: забывший язык не должен читать чужую речь.
    change([]);
    expect(calls).toHaveLength(count + 1);
    change(languages.all);
    change([]);
    change(languages.all);
    expect(calls).toHaveLength(count + 1);
    await vi.advanceTimersByTimeAsync(PUBLISH_DELAY);
    expect(calls).toHaveLength(count + 2);
    change([]);
    stop();
    await vi.advanceTimersByTimeAsync(PUBLISH_DELAY);
    expect(calls).toHaveLength(count + 2);
    vi.useRealTimers();
  });

  it.each([
    ['функцию выключили', { tongues: false }, 1],
    ['выключили весь подраздел', { 'group-chat': false, tongues: true }, 1],
    ['участник вышел из мира', { 'group-chat': true, tongues: true }, 0],
  ])(
    'предупреждает о выбранном языке, только если функцию выключил мастер: %s',
    (_, settings, count) => {
      const { speak, notices } = setup({ settings });
      speak('эльф');
      stop();
      const warnings = notices.filter((text) => String(text).includes('Дальше — обычная речь'));
      expect(warnings).toHaveLength(count);
    },
  );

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
      pickLanguage(player, label);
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

  it.each(['', '{"elvish":["spy"]}', '{"users":["spy"],"lang', '[]', 'null'])(
    'испорченному списку не верит: %s',
    (listeners) => {
      const { speak, send, notices, calls } = setup({ settings: { listeners } });
      speak('Эльфийский');
      calls.length = 0;
      // Угадывать получателей нельзя: текст остаётся у автора, а мастера просим о списке.
      expect(send(typed('У мельницы'))).toBe(false);
      expect(notices).toEqual([expect.stringContaining('Ещё неизвестно')]);
      expect(calls).toEqual([['socket.emit', 'listeners:ask', null, { to: 'gm' }]]);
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

  describe('свой список', () => {
    const settings = { languages: 'Эльфийский' };
    const ranger = { kind: 'actor', id: 'ranger' } as const;
    const readSaved = (settings: Record<string, SettingValue>) =>
      settings.listeners && (JSON.parse(settings.listeners as string) as { users: string[] }).users;

    it('язык, который владелец персонажа вписал себе сам, речь не открывает', async () => {
      const world: Record<string, SettingValue> = { ...settings };
      const fake = setup({ isGM: true, own: true, settings: world });
      await flushPromises();
      expect(readSaved(world)).toEqual([]);
      await fake.api.moduleData.set(ranger, 'languages', ['эльфийский']);
      fake.emit('actor:updated', fake.entities[1]!);
      await flushPromises();
      expect(readSaved(world)).toEqual([]);
      fake.speak('эльф');
      const sent = fake.send(typed('Засада')) as OutgoingMessage;
      expect(sent.restrictedContent!.userIds).toEqual([]);
    });

    it('отметки из прежней версии переносит один раз и просит проверить', async () => {
      const world: Record<string, SettingValue> = { ...settings };
      const fake = createApi(world);
      fake.entities.push({ id: 'ranger', name: 'Следопыт', ownerIds: ['friend'] });
      await fake.api.moduleData.set(ranger, 'languages', ['эльфийский']);
      stop = startTongues(fake.api);
      await flushPromises();
      expect(readSaved(world)).toEqual(['friend']);
      expect(fake.notices).toEqual([expect.stringContaining('Следопыт')]);

      stop();
      fake.notices.length = 0;
      fake.entities.push({ id: 'spy', name: 'Шпион', ownerIds: ['spy'] });
      await fake.api.moduleData.set({ kind: 'actor', id: 'spy' }, 'languages', ['эльфийский']);
      stop = startTongues(fake.api);
      await flushPromises();
      expect(readSaved(world)).toEqual(['friend']);
      expect(fake.notices).toEqual([]);
    });

    it('забытый язык не читается, даже если копия на персонаже не сохранилась', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const world: Record<string, SettingValue> = { ...settings };
      const fake = setup({ isGM: true, own: true, settings: world });
      fake.stored.set('languages:ranger', ['эльфийский']);
      fake.receive('languages:changed', null);
      await vi.waitFor(() => expect(readSaved(world)).toEqual(['friend']));
      fake.api.moduleData.set = () => Promise.reject(new Error('Нет связи'));
      await fake.menu.get('languages')!.onSelect({ entityId: 'ranger' });
      const { props } = fake.modals.get('modal')!;
      await (props as { onSave: (ids: string[]) => Promise<void> }).onSave([]);
      await vi.waitFor(() => expect(readSaved(world)).toEqual([]));
      vi.restoreAllMocks();
    });

    describe('отметки ещё не прочитаны', () => {
      function prepare(getAll: (read: () => Promise<Record<string, unknown>>) => Promise<unknown>) {
        const world: Record<string, SettingValue> = { languages: 'Эльфийский, Гномий' };
        const fake = createApi(world, { isGM: true });
        fake.entities.push({ id: 'ranger', name: 'Следопыт', ownerIds: ['friend'] });
        fake.stored.set('languages:#moved', true);
        fake.stored.set('languages:ranger', ['эльфийский']);
        const read = fake.api.storage.getAll;
        fake.api.storage.getAll = () => getAll(read) as ReturnType<typeof read>;
        stop = startTongues(fake.api);
        const open = () => fake.menu.get('languages')!.onSelect({ entityId: 'ranger' });
        const knownIds = () => fake.modals.get('modal')?.props?.knownIds;
        return { fake, world, open, knownIds };
      }

      it('окно ждёт их и показывает прежние языки', async () => {
        let answer = () => {};
        const delayed = new Promise<void>((resolve) => (answer = resolve));
        const { fake, open, knownIds } = prepare((read) => delayed.then(read));
        const opened = open();
        await flushPromises();
        expect(fake.modals.size).toBe(0);
        answer();
        await opened;
        expect(knownIds()).toEqual(['эльфийский']);
      });

      it('после сбоя окно не открывается пустым, а следующая попытка читает снова', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        let isDown = true;
        const { fake, world, open, knownIds } = prepare((read) =>
          isDown ? Promise.reject(new Error('Нет связи')) : read(),
        );
        await flushPromises();
        await open();
        expect(fake.modals.size).toBe(0);
        expect(fake.notices.at(-1)).toContain('Не удалось прочитать языки');
        isDown = false;
        await open();
        expect(knownIds()).toEqual(['эльфийский']);
        await flushPromises();
        expect(readSaved(world)).toEqual(['friend']);
      });
    });

    it('языки прежней версии переносит и персонажам, которые появились позже', async () => {
      const world: Record<string, SettingValue> = { ...settings };
      const fake = createApi(world);
      stop = startTongues(fake.api);
      await flushPromises();
      fake.entities.push({ id: 'ranger', name: 'Следопыт', ownerIds: ['friend'] });
      await fake.api.moduleData.set(ranger, 'languages', ['эльфийский']);
      fake.emit('actor:updated', fake.entities[0]!);
      await flushPromises();
      expect(fake.stored.get('languages:ranger')).toEqual(['эльфийский']);
      expect(readSaved(world)).toEqual(['friend']);
    });

    it('правку другого мастера подхватывает', async () => {
      const world: Record<string, SettingValue> = { ...settings };
      const fake = setup({ isGM: true, own: true, settings: world });
      await flushPromises();
      fake.stored.set('languages:ranger', ['эльфийский']);
      fake.receive('languages:changed', null);
      await flushPromises();
      expect(readSaved(world)).toEqual(['friend']);
    });
  });

  it('окно языков закрывается без изменений и остаётся открытым при отказе', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const settings = { languages: 'Эльфийский' };
    const fake = setup({ isGM: true, own: true, settings });
    const { set } = fake.api.moduleData;
    const save = async () => {
      await fake.menu.get('languages')!.onSelect({ entityId: 'ranger' });
      const { component, props } = fake.modals.get('modal')!;
      const form = mount(component, { props });
      await form.get('form').trigger('submit');
      await flushPromises();
      form.unmount();
    };
    await save();
    await save();
    expect([fake.modals.size, fake.notices.join().includes('не сохранились')]).toEqual([0, false]);

    fake.api.moduleData.set = () => Promise.reject(new Error('Нет связи'));
    await save();
    expect(fake.modals.size).toBe(1);
    // Настоящая отметка уже сменилась, не дошла только копия для игрока.
    expect(fake.notices.at(-1)).toBe(
      'Игрок пока видит прежние языки. Сохраните ещё раз: Нет связи',
    );
    fake.api.storage.set = () => Promise.reject(new Error('Нет связи'));
    await save();
    expect(fake.notices.at(-1)).toBe('Языки не сохранились: Нет связи');
    fake.api.moduleData.set = set;
    vi.restoreAllMocks();
  });
});
