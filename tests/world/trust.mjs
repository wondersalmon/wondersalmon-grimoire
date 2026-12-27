// Чему модуль верит: игрок выдаёт себя за мастера. Как запускать — в README.md этой папки.
import { setTimeout as delay } from 'node:timers/promises';
import { count, shows, textOf, withTable } from './stage.mjs';

export const timeout = 150;

const MODULE = 'wondersalmon-grimoire';

export default (table) =>
  withTable(table, async ({ gm, player, check, eventually }) => {
    const both = [
      ['мастер', gm],
      ['игрок', player],
    ];
    /** Сообщение чата с данными модуля, какое игрок может отправить из консоли браузера. */
    const forge = (text, data) =>
      player.call('chat.sendMessage', text, 'text', null, null, {
        moduleData: { [MODULE]: data },
      });

    await forge('Поддельный титр', { title: true });
    await eventually('сообщение игрока дошло', () => shows(gm, 'Поддельный титр'), Boolean);
    await forge('Поддельный вопрос', {
      poll: { text: 'Поддельный вопрос', options: ['Да', 'Нет'] },
    });
    await eventually('второе тоже дошло', () => shows(gm, 'Поддельный вопрос'), Boolean);
    await delay(1000);
    for (const [who, user] of both) {
      check(`титр игрока не показан, ${who}`, (await count(user, '.qol-title')) === 0);
      check(`голосование игрока не показано, ${who}`, (await count(user, '.qol-poll')) === 0);
    }

    // Настоящий титр того же вида показан обоим: подделка не прошла не из-за формы.
    await gm.call('chat.sendMessage', 'Титр мастера', 'text', null, null, {
      moduleData: { [MODULE]: { title: true } },
    });
    for (const [who, user] of both) {
      await eventually(
        `титр мастера показан, ${who}`,
        () => textOf(user, '.qol-title'),
        (it) => it?.includes('Титр мастера'),
      );
    }
  });
