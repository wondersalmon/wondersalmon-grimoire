// Раздел «Бытовая магия» в настоящем мире. Как запускать — в README.md этой папки.
import { setTimeout as delay } from 'node:timers/promises';
import { count, isDrawn, placeOf, setPaused, shows, textOf, withTable } from './stage.mjs';

export const timeout = 200;

export default (table) =>
  withTable(
    table,
    async ({ gm, player, check, eventually, onTidy, sceneId, hero, rat, second, before }) => {
      const both = [
        ['мастер', gm],
        ['игрок', player],
      ];
      const isAt = (place) => (it) => it === place;

      onTidy('голосование и перерыв', async ({ gm: master, player: guest }) => {
        if ((await master.labels('Закончить')).some(({ label }) => label === 'Закончить'))
          await master.press('Закончить');
        if (await count(master, '.qol-break__close'))
          await master.ui('press', '--id', 'grimoire-break-end');
        await delay(500);
        await setPaused(master, before.paused);
        for (const user of [master, guest]) {
          if (await count(user, '.qol-poll--collapsed')) await user.press('Развернуть голосование');
          if ((await user.labels('Скрыть голосование')).length > 0)
            await user.press('Скрыть голосование');
        }
      });

      // Титр
      await gm.say('/титр Три дня спустя');
      for (const [who, user] of both) {
        await eventually(
          `титр, ${who}`,
          () => textOf(user, '.qol-title'),
          (it) => it?.includes('Три дня спустя'),
        );
      }

      check('у игрока нет кнопки закрепления', (await count(player, '.qol-title__pin')) === 0);
      await gm.press('Закрепить титр у всех');
      await delay(8000);
      for (const [who, user] of both)
        check(`закреплённый титр не гаснет, ${who}`, (await count(user, '.qol-title')) === 1);
      await gm.press('Убрать титр у всех');
      for (const [who, user] of both)
        await eventually(
          `титр убран, ${who}`,
          () => count(user, '.qol-title'),
          (it) => it === 0,
        );

      // Голосование
      await gm.say('/выбор Куда идём? @ *Лес *Город');
      await eventually(
        'у игрока панель голосования',
        () => textOf(player, '.qol-poll'),
        (it) => it?.includes('Куда идём?'),
      );
      await player.press('Лес');
      await eventually(
        'мастер видит голос',
        () => textOf(gm, '.qol-poll'),
        (it) => it?.includes('Голосов: 1'),
      );
      await player.press('Город');
      await eventually(
        'голос можно сменить',
        () =>
          gm.eval(
            `[...document.querySelectorAll('.qol-poll__count')].map((it) => it.textContent.trim()).join()`,
          ),
        (it) => it === '0,1',
      );
      await player.press('Свернуть голосование');
      await eventually(
        'вопрос свёрнут в плашку',
        () => textOf(player, '.qol-poll--collapsed'),
        (it) => it === 'Голосование',
      );
      await player.press('Развернуть голосование');
      await eventually(
        'плашка возвращает вопрос',
        () => textOf(player, '.qol-poll'),
        (it) => it?.includes('Город'),
      );
      await gm.press('Закончить');
      for (const [who, user] of both) {
        await eventually(
          `победитель, ${who}`,
          () => textOf(user, '.qol-poll__option--best'),
          (it) => it?.includes('Город'),
        );
        await user.press('Скрыть голосование');
        await eventually(
          `панель скрыта, ${who}`,
          () => count(user, '.qol-poll'),
          (it) => it === 0,
        );
      }

      // Подсказка в поле чата: видна при наборе, в сообщение не попадает.
      const hint = () => textOf(gm, '.qol-chat-line');
      await gm.eval(`document.querySelector('.chat-input-root [contenteditable="true"]').focus()`);
      await gm.type('/vote ');
      await eventually('подсказка синтаксиса', hint, (it) =>
        it?.startsWith('Вопрос @ *Вариант *Вариант'),
      );
      await gm.type('Куда? @ *Лес');
      await eventually('подсказывает, чего не хватает', hint, (it) => it?.startsWith('*Вариант\n'));
      await gm.eval(`document.execCommand('selectAll'), document.execCommand('delete')`);
      await eventually('на пустом поле подсказки нет', hint, (it) => it === null);

      // Языки: выбор у поля чата, у игрока руны
      await gm.press('На каком языке говорить');
      await eventually(
        'список языков открыт',
        () => count(gm, '.qol-tongues-list'),
        (it) => it === 1,
      );
      await gm.type('эльф');
      await gm.key('Enter');
      await eventually(
        'язык подписан над полем',
        () => textOf(gm, '.qol-tongues__current'),
        (it) => it === 'Язык: Эльфийский',
      );
      await gm.say('Встретимся у старой мельницы!');
      await eventually('мастер видит свою речь', () => shows(gm, 'старой мельницы'), Boolean);
      await eventually('у игрока руны', () => shows(player, 'Незнакомый язык'), Boolean);
      check('настоящего текста у игрока нет', !(await shows(player, 'мельницы')));
      await gm.press('Вернуться к обычной речи');
      await eventually(
        'обычная речь вернулась',
        () => count(gm, '.qol-tongues__badge'),
        (it) => it === 0,
      );

      // Перерыв
      await setPaused(gm, false);
      await gm.press('Объявить перерыв');
      await eventually(
        'у игрока панель перерыва',
        () => count(player, '.qol-break'),
        (it) => it === 1,
      );
      for (const [who, user] of both) {
        await eventually(
          `перерыв ставит мир на паузу, ${who}`,
          async () => (await user.state()).paused,
          Boolean,
        );
      }
      for (const [button, status] of [
        ['Отхожу', 'перерыв'],
        ['Я здесь', 'на месте'],
      ]) {
        await player.press(button);
        await eventually(
          `мастер видит «${status}»`,
          () => textOf(gm, '.qol-break__status'),
          (it) => it === status,
        );
      }
      await gm.ui('press', '--id', 'grimoire-break-end');
      for (const [who, user] of both) {
        await eventually(
          `перерыв окончен, ${who}`,
          () => count(user, '.qol-break'),
          (it) => it === 0,
        );
      }
      for (const [who, user] of both) {
        await eventually(
          `пауза снята, ${who}`,
          async () => (await user.state()).paused,
          (it) => it === false,
        );
      }
      // Перерыв закончили раньше, чем сервер ответил на нажатие паузы.
      await gm.eval(`(() => {
      const press = (label) => {
        const found = document.querySelector(
          '[aria-label="' + label + '"]:not([data-ui-id="grimoire-break-end"]), ' +
          '[title="' + label + '"]:not([data-ui-id="grimoire-break-end"])'
        );
        found?.closest('button').click();
        return Boolean(found);
      };
      const isOpened = press('Объявить перерыв');
      setTimeout(() => (globalThis.isBreakEnded = isOpened && press('Закончить перерыв')));
    })()`);
      await delay(4000);
      check('перерыв начат и закончен подряд', (await gm.eval('globalThis.isBreakEnded')) === true);
      check('быстро законченный перерыв паузу не оставил', (await gm.state()).paused === false);

      // Прикрепление: крыса едет за героем и держит расстояние.
      await gm.select(rat.tokenId);
      await gm.menu(hero.tokenId, 'Прикрепить сюда выделенных');
      await delay(500);
      await gm.call('tokens.move', sceneId, hero.tokenId, { x: 525, y: 325 });
      for (const [who, user] of both) {
        await eventually(
          `прикреплённый едет следом, ${who}`,
          () => placeOf(user, rat.tokenId),
          isAt('700,300'),
        );
      }
      await gm.menu(rat.tokenId, 'Открепить');
      await delay(500);
      await gm.call('tokens.move', sceneId, hero.tokenId, { x: 625, y: 325 });
      await eventually('герой ушёл один', () => placeOf(gm, hero.tokenId), isAt('600,300'));
      await delay(700);
      check(
        'откреплённый остался',
        (await placeOf(gm, rat.tokenId)) === '700,300',
        await placeOf(gm, rat.tokenId),
      );

      // Посадка: носитель крупный, иначе пассажир закрыл бы его от щелчка.
      const carrierOf = (user) =>
        user.eval(
          `globalThis.__vttgBridge.api.scene.getCurrentScene().tokens.find(({ id }) => id === '${hero.tokenId}')?.carriedBy?.tokenId ?? null`,
        );
      const isSeated = async (title) => {
        for (const [who, user] of both) {
          await eventually(
            `${title}, ${who}`,
            () => carrierOf(user),
            (it) => it === rat.tokenId,
          );
        }
      };
      const unseat = async (title) => {
        await gm.menu(hero.tokenId, 'Открепить');
        await eventually(
          title,
          () => carrierOf(gm),
          (it) => it === null,
        );
      };
      const placeHero = async (x, place) => {
        await gm.call('tokens.move', sceneId, hero.tokenId, { x, y: 325 });
        await eventually(
          `герой на месте ${place}`,
          () => placeOf(player, hero.tokenId),
          isAt(place),
        );
        await delay(700);
      };
      const userId = (await player.state()).user.id;
      await gm.call('creatures.update', rat.actorId, { ownerIds: [userId], token: { scale: 2 } });
      await placeHero(675, '650,300');
      await player.select(hero.tokenId);
      await player.menu(rat.tokenId, 'Посадить сюда выделенных');
      await isSeated('игрок посадил свой токен на свой');
      await unseat('мастер ссадил посаженного игроком');

      await placeHero(725, '700,300');
      await gm.select(hero.tokenId);
      await gm.menu(rat.tokenId, 'Прикрепить сюда выделенных');
      await isSeated('стоящего на носителе везёт VTTG');
      await gm.call('tokens.move', sceneId, rat.tokenId, { x: 650, y: 450 });
      for (const [who, user] of both) {
        await eventually(
          `пассажир приехал на своём месте, ${who}`,
          () => placeOf(user, hero.tokenId),
          isAt('600,400'),
        );
      }
      await delay(700);
      await unseat('«Открепить» ссаживает');
      await gm.call('creatures.update', rat.actorId, { ownerIds: [], token: { scale: 1 } });
      // В одной клетке щелчок достался бы только верхнему: возвращаем обоих на прежние места.
      await gm.call('tokens.move', sceneId, rat.tokenId, { x: 725, y: 325 });
      await eventually('крыса вернулась', () => placeOf(gm, rat.tokenId), isAt('700,300'));
      await placeHero(625, '600,300');
      await delay(700);

      // Собрать группу: зовём всех на пустую клетку в 250 точках выше второй крысы.
      // Ниже нельзя: внизу экрана токены закрывает карточка выделенного персонажа.
      const { x, y, scale } = await gm.look(second.tokenId);
      await gm.select(hero.tokenId, rat.tokenId);
      await gm.click(x, y - 250 * scale, 'right');
      await gm.press('Собрать выделенных сюда');
      const isNear = (place) => {
        const [left, top] = place.split(',').map(Number);
        return Math.abs(left - 400) <= 100 && Math.abs(top - 150) <= 100;
      };
      for (const [who, user] of both) {
        for (const [name, { tokenId }] of [
          ['герой', hero],
          ['крыса', rat],
        ]) {
          await eventually(`${name} пришёл на сбор, ${who}`, () => placeOf(user, tokenId), isNear);
        }
      }
      check(
        'токены не встали друг на друга',
        (await placeOf(gm, hero.tokenId)) !== (await placeOf(gm, rat.tokenId)),
      );

      // Жребий
      await delay(1000);
      await gm.select(hero.tokenId, rat.tokenId);
      await gm.menu(hero.tokenId, 'Выбрать случайно');
      await eventually('мастер узнал, кого выбрали', () => shows(gm, 'Жребий: [тест]'), Boolean);
      const rings = async () =>
        Number(await isDrawn(gm, hero, 'random-pick')) +
        Number(await isDrawn(gm, rat, 'random-pick'));
      await eventually('обведён один токен', rings, (it) => it === 1);
    },
  );
