import { h, shallowRef } from 'vue';

import { isFeatureEnabled } from '../shared/featureRunner';
import { attempt } from '../shared/report';
import { listen, withCleanups } from '../shared/scope';
import type { ModuleApi, OutgoingMessage, SystemLanguage } from '../shared/vttg';
import { addCommand } from '../chat-hint/commands';
import { RESTORE_DELAY, restoreDraft, toPlainText } from './draft';
import { garble } from './garble';
import KnownLanguages from './KnownLanguages.vue';
import { createKnowledge, type Spoken } from './knowledge';
import LanguagePicker from './LanguagePicker.vue';
import { createListeners } from './listeners';
import { trackSpeaker } from './speaker';
import '../shared/overlay.css';
import './tongueMark.css';

const SLOT = 'chat:composer-actions';
const COMMAND = 'язык';
const MENU_ITEM = 'languages';
const NO_LANGUAGES = 'Языков не знает';
const UNKNOWN_LANGUAGE = 'Тот, за кого вы говорите, не знает выбранный язык';
/** Сколько недавних языков держать под рукой. */
const RECENT_COUNT = 3;
const NOT_READY = 'Ещё неизвестно, кто поймёт этот язык. Нужен мастер в мире, повторите чуть позже';
const WILL_BE_OPEN = 'Отправите ещё раз — прочитают все';

/**
 * Пометка языка. Из разметки VTTG пропускает в чат только простые теги без классов,
 * поэтому tongueMark.css узнаёт её по тройному курсиву: сам человек так не напишет.
 */
const mark = (label: string): string => `<em><em><em>${escapeHtml(label)}</em></em></em>`;

const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/**
 * Речь на языках: настоящий текст получают мастера, автор и игроки, чьи
 * персонажи знают язык, остальные видят руны. Скрывает текст сервер.
 */
export const startTongues = (api: ModuleApi): (() => void) =>
  withCleanups((onStop) => {
    const knowledge = createKnowledge(api, onStop, () => refresh());
    const listeners = createListeners(api, onStop, knowledge);

    const selectedId = shallowRef<string | null>(null);
    const recentIds = shallowRef<readonly string[]>([]);
    /** Язык сбросили за человека, и он ещё не подтвердил, что говорит открыто. */
    let isResetUnconfirmed = false;
    onStop(() => {
      // Функцию или весь подраздел выключили посреди разговора: человек думает, что говорит тайно.
      if (!selectedId.value && !isResetUnconfirmed) return;
      if (isFeatureEnabled(api, 'group-chat', 'tongues')) return;
      api.notifications.warning('Дальше — обычная речь', 'Мастер выключил языки');
    });
    const speaker = trackSpeaker(api, onStop, () => {
      if (dropUnknown()) api.notifications.info('Дальше — обычная речь', UNKNOWN_LANGUAGE);
    });
    const spoken = shallowRef<Spoken>(knowledge.listSpoken(speaker.id.value));

    function update(): void {
      spoken.value = knowledge.listSpoken(speaker.id.value);
    }

    const findSelected = () => spoken.value.languages.find(({ id }) => id === selectedId.value);

    /** Сбрасывает язык, которого говорящий не знает. */
    function dropUnknown(): boolean {
      update();
      if (!selectedId.value || findSelected()) return false;
      selectedId.value = null;
      isResetUnconfirmed = true;
      return true;
    }

    function refresh(): void {
      update();
      listeners.refresh();
    }

    function select(languageId: string | null): void {
      selectedId.value = languageId;
      isResetUnconfirmed = false;
      if (!languageId) return;
      const others = recentIds.value.filter((id) => id !== languageId);
      recentIds.value = [languageId, ...others].slice(0, RECENT_COUNT);
      listeners.refresh();
    }

    let restoreTimer: ReturnType<typeof setTimeout> | undefined;
    /** Текст, который ждёт возврата в поле чата. */
    let heldText: string | null = null;
    const showHeld = () => {
      if (heldText !== null) api.notifications.info('Текст сообщения', heldText);
      heldText = null;
    };
    onStop(() => {
      clearTimeout(restoreTimer);
      showHeld();
    });

    /** Отменяет отправку, но не теряет набранное. */
    function holdBack({ content }: OutgoingMessage): false {
      const text = toPlainText(content);
      heldText = text;
      clearTimeout(restoreTimer);
      restoreTimer = setTimeout(() => {
        if (restoreDraft(text)) heldText = null;
        showHeld();
      }, RESTORE_DELAY);
      return false;
    }

    function translate(message: OutgoingMessage) {
      const { content, type, source, restrictedContent } = message;
      if (source !== 'input') return;

      speaker.id.value = message.actingEntityId ?? null;
      if (type !== 'text' || restrictedContent) {
        update();
        return;
      }
      dropUnknown();
      if (isResetUnconfirmed) {
        // Человек думает, что говорит тайно. Открыто отправляем только со второго раза.
        isResetUnconfirmed = false;
        api.notifications.warning('Сообщение не ушло', `${UNKNOWN_LANGUAGE}. ${WILL_BE_OPEN}`);
        return holdBack(message);
      }
      const language = findSelected();
      if (!language) return;
      const userIds = listeners.whoKnows(language.id);
      if (!userIds) {
        listeners.refresh();
        api.notifications.warning('Сообщение не ушло', NOT_READY);
        return holdBack(message);
      }
      return {
        // Название языка видят только те, кто его понял.
        content: `${content} ${mark(language.label)}`,
        restrictedContent: {
          userIds,
          fallbackContent: `${garble(content)} ${mark('Незнакомый язык')}`,
        },
      };
    }

    /** Почему список пуст. `null` — не пуст, или языков в мире нет вовсе. */
    function describeEmpty(): string | null {
      const { languages, isUnclear } = spoken.value;
      if (languages.length > 0 || knowledge.listAll().length === 0) return null;
      return isUnclear ? 'Щёлкните по токену персонажа, за которого говорите' : NO_LANGUAGES;
    }

    listen(api, onStop, 'preSend:chat', (message) => {
      try {
        return translate(message);
      } catch (error) {
        // Лучше не отправить, чем показать всем то, что должны были понять не все.
        console.error(`[${api.moduleId}] Не удалось перевести сообщение`, error);
        api.notifications.error('Сообщение не ушло', 'Не получилось перевести его на язык');
        return holdBack(message);
      }
    });
    // Список слушателей по этому же событию обновит мастер, просить его не нужно.
    listen(api, onStop, 'actor:updated', () => {
      update();
      knowledge.adoptLate();
      if (listeners.isGM) listeners.publishSoon();
    });
    onStop(api.settings.onChange('languages', refresh));

    api.extensions.register({
      slotName: SLOT,
      label: 'Язык речи',
      icon: 'tabler:language',
      component: {
        props: ['isDisabled'],
        render: ({ isDisabled }: { isDisabled?: boolean }) =>
          h(LanguagePicker, {
            languages: spoken.value.languages,
            hint: describeEmpty(),
            selectedId: selectedId.value,
            recentIds: recentIds.value,
            isDisabled,
            onOpen: refresh,
            onPick: select,
          }),
      },
    });
    onStop(() => api.extensions.unregister(SLOT));

    addCommand(api, onStop, {
      name: COMMAND,
      aliases: ['lang'],
      description: 'Название языка. Без него — обычная речь',
      syntax: {
        missing: (text) => (text ? '' : 'Название языка'),
        example: '/язык эльфийский',
      },
      run({ argumentsText }) {
        const query = argumentsText.trim().toLowerCase();
        if (!query) {
          select(null);
          return undefined;
        }
        update();
        const { languages } = spoken.value;
        const labelOf = ({ label }: SystemLanguage) => label.toLowerCase();
        const language =
          languages.find((it) => labelOf(it) === query) ??
          languages.find((it) => labelOf(it).startsWith(query));
        if (!language) {
          const known = languages.map(({ label }) => label).join(', ');
          return known ? `Можно говорить на языках: ${known}` : (describeEmpty() ?? NO_LANGUAGES);
        }
        select(language.id);
        return undefined;
      },
    });

    let modalId: string | null = null;
    onStop(() => {
      if (modalId) api.modals.close(modalId);
    });

    api.contextMenu.register({
      id: MENU_ITEM,
      target: 'actor',
      label: 'Языки',
      icon: 'tabler:language',
      gmOnly: true,
      isVisible: () => knowledge.isOwnList() && knowledge.listOwn().length > 0,
      async onSelect({ entityId }) {
        // С непрочитанными отметками окно вышло бы пустым, и сохранение стёрло бы прежние.
        if (!knowledge.isReady() && !(await knowledge.load())) return;
        const actor = api.scene.getAllActors().find(({ id }) => id === entityId);
        const openedId = api.modals.open({
          title: `Языки: ${actor?.name ?? 'персонаж'}`,
          component: KnownLanguages,
          props: {
            languages: knowledge.listOwn(),
            knownIds: knowledge.listKnown({ id: entityId }).map(({ id }) => id),
            async onSave(languageIds: string[]) {
              await attempt(api, 'Языки не сохранились', async () => {
                if (await knowledge.setKnown(entityId, languageIds)) api.modals.close(openedId);
              });
            },
          },
        });
        modalId = openedId;
      },
    });
    onStop(() => api.contextMenu.unregister(MENU_ITEM));
    void knowledge.load();
  });
