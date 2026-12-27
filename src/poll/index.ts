import type { Feature } from '../shared/featureRunner';
import { withCleanups } from '../shared/scope';
import { addCommand } from '../chat-hint/commands';
import { addToOverlay } from '../shared/sceneOverlay';
import { readUserName } from '../shared/userName';
import { sendPoll } from './pollMessage';
import PollPanel from './PollPanel.vue';
import { createPollRoom } from './pollRoom';
import { EXAMPLE, findMissing, parseQuestion } from './question';

const COMMAND = 'выбор';

/** Голосование: мастер задаёт вопрос командой чата, участники жмут кнопки. */
export const poll: Feature = {
  key: 'poll',
  start: (api) =>
    withCleanups((onStop) => {
      const userId = api.scene.getLoggedUserId();
      if (!userId) return;

      const room = createPollRoom(api, { userId, name: readUserName(api) });
      onStop(room.stop);
      onStop(addToOverlay(api, { id: 'poll', order: 6, component: PollPanel, props: { room } }));

      if (!api.scene.isGM()) return;
      addCommand(api, onStop, {
        name: COMMAND,
        aliases: ['vote', 'poll'],
        description: 'Вопрос @ *Вариант *Вариант. Без вариантов — Да и Нет',
        syntax: { missing: findMissing, example: EXAMPLE },
        run({ argumentsText }) {
          const { value: shown } = room.current;
          // Чужое голосование не мешает: закончить его может только его автор.
          if (shown && !shown.counts && room.isMine(shown)) {
            return 'Сначала закончите прошлое голосование';
          }
          const question = parseQuestion(argumentsText);
          if (typeof question === 'string') return question;
          return sendPoll(api, question) ? undefined : 'Сообщение не отправилось';
        },
      });
    }),
};
