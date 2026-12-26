import type { Feature } from '../shared/featureRunner';
import { withCleanups } from '../shared/scope';
import type { ChatMessage } from '../shared/vttg';
import { addCommand } from '../chat-hint/commands';
import { createCaption } from './caption';
import { createPin } from './pin';

const COMMAND = 'титр';
const DATA_KEY = 'title';
const MAX_LENGTH = 120;

/**
 * Команда мастера «/титр Текст»: крупная надпись поверх сцены у всех. Идёт
 * сообщением чата, поэтому остаётся в истории и слушается поля «Кому».
 */
export const title: Feature = {
  key: 'title',
  start: (api) =>
    withCleanups((onStop) => {
      const isGM = api.scene.isGM();
      const caption = createCaption(api, DATA_KEY, isGM ? { onPin: () => pin.toggle() } : {});
      onStop(caption.stop);

      const readText = ({ type, content, moduleData }: ChatMessage): string | null =>
        type === 'text' && moduleData?.[api.moduleId]?.[DATA_KEY] === true
          ? content.slice(0, MAX_LENGTH)
          : null;
      const pin = createPin(api, onStop, caption, (messageId) => {
        const message = api.chat.getMessages().find(({ id }) => id === messageId);
        return message ? readText(message) : null;
      });

      const hookId = api.hooks.on('chat:message', (message) => {
        const text = readText(message);
        if (text === null) return;
        pin.replace();
        caption.show(text, message.id);
      });
      onStop(() => api.hooks.off(hookId));

      if (!isGM) return;
      addCommand(api, onStop, {
        name: COMMAND,
        aliases: ['title'],
        description: 'Текст: крупная надпись поверх сцены у всех',
        syntax: {
          missing: (text) => (text ? '' : 'Текст надписи'),
          example: '/титр Три дня спустя',
        },
        run({ argumentsText }) {
          const text = argumentsText.trim();
          if (!text) return 'Напишите текст: /титр Три дня спустя';
          if (text.length > MAX_LENGTH) return `Титр длиннее ${MAX_LENGTH} символов`;

          const messageId = api.chat.sendMessage(text, 'text', undefined, undefined, {
            speakerEntityId: null,
            moduleData: { [api.moduleId]: { [DATA_KEY]: true } },
            // Только вид в чате. Надпись на экране берёт текст сообщения.
            blocks: [{ icon: 'tabler:movie', title: 'Титр', rows: [{ name: text }] }],
          });
          if (messageId === null) return 'Сообщение не отправилось';
        },
      });
    }),
};
