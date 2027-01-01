// Раздел «Боевая магия» в настоящем мире. Как запускать — в README.md этой папки.
import { setTimeout as delay } from 'node:timers/promises';
import {
  count,
  creature,
  isDrawn,
  listCopies,
  pickFromList,
  placeOf,
  setChoice,
  shows,
  textOf,
  withTable,
} from './stage.mjs';

export const timeout = 200;

export default (table) =>
  withTable(
    table,
    async ({
      gm,
      player,
      check,
      eventually,
      onTidy,
      sceneId,
      neighborId,
      hero,
      rat,
      second,
      sampleId,
    }) => {
      const both = [
        ['мастер', gm],
        ['игрок', player],
      ];
      const fight = async () => (await gm.state()).combat;
      const totals = async () =>
        Object.fromEntries((await fight()).entries.map(({ actorId, total }) => [actorId, total]));
      const hurt = (current) =>
        gm.call('creatures.update', rat.actorId, { system: creature(current) });

      await gm.call('combat.start');
      await gm.wait('api.combat.getEncounter()?.isActive');
      await gm.call('combat.add', [hero.actorId, rat.actorId]);
      await gm.wait('api.combat.getEncounter().entries.length === 2');
      // Инициатива, заданная сразу после добавления, иногда теряется.
      await delay(700);
      for (const [{ actorId }, total] of [
        [hero, 15],
        [rat, 5],
      ]) {
        await gm.call('combat.setInitiative', actorId, total);
        await eventually(`инициатива ${total}`, totals, (it) => it[actorId] === total);
      }

      // Твой ход
      await gm.call('combat.nextTurn');
      for (const [who, user] of both) {
        await eventually(`кольцо у ходящего, ${who}`, () => isDrawn(user, hero, 'turn-ring'));
      }
      check('вне боя кольца нет', !(await isDrawn(gm, second, 'turn-ring')));
      await gm.call('combat.nextTurn');
      await eventually(
        'игрок узнал, что ходит следующим',
        () => shows(player, 'Вы ходите следующим'),
        Boolean,
      );

      // Смена сцены уничтожает рисунки: раньше после неё падало каждое событие боя.
      for (const id of [neighborId, sceneId]) {
        await gm.call('scene.openScene', id);
        await gm.wait(`api.scene.getCurrentScene()?.id === ${JSON.stringify(id)}`);
        await delay(500);
      }
      await gm.call('combat.nextTurn');
      await eventually('кольцо после смены сцены', () => isDrawn(gm, hero, 'turn-ring'));

      // Своё напоминание игрока: видит он один.
      await player.menu(hero.tokenId, 'Напомнить в бою');
      await player.wait(`document.querySelector('.qol-reminder input')`, 5);
      check(
        'игроку не предлагают писать в чат',
        (await count(player, '.qol-reminder select')) === 0,
      );
      await player.eval(`document.querySelector('.qol-reminder input').focus()`);
      await player.type('Личное напоминание');
      await player.press('Напомнить');
      await eventually(
        'окно игрока закрылось',
        () => count(player, '.qol-reminder'),
        (it) => it === 0,
      );

      // Напоминание: срабатывает у мастера в начале хода героя через раунд.
      await gm.menu(hero.tokenId, 'Напомнить в бою');
      await gm.wait(`document.querySelector('.qol-reminder input')`, 5);
      await gm.eval(`document.querySelector('.qol-reminder input').focus()`);
      await gm.type('Проверка напоминания');
      await gm.press('Напомнить');
      await eventually(
        'окно напоминания закрылось',
        () => count(gm, '.qol-reminder'),
        (it) => it === 0,
      );
      check('напоминание молчит до срока', !(await shows(gm, 'Проверка напоминания')));
      for (let step = 0; step < 2; step++) {
        await gm.call('combat.nextTurn');
        await delay(500);
      }
      await eventually('напоминание пришло', () => shows(gm, 'Проверка напоминания'), Boolean);
      check('игроку оно не показано', !(await shows(player, 'Проверка напоминания')));
      await eventually(
        'своё напоминание пришло игроку',
        () => shows(player, 'Личное напоминание'),
        Boolean,
      );
      check('мастеру оно не показано', !(await shows(gm, 'Личное напоминание')));

      // Сбор в бой: клавишей и из меню
      await gm.select(second.tokenId);
      await gm.key('b');
      await eventually('B добавляет выделенный токен', totals, (it) => second.actorId in it);
      await gm.call('combat.remove', second.actorId);
      await eventually('вторая крыса убрана', totals, (it) => !(second.actorId in it));
      await gm.select(hero.tokenId);
      await gm.menu(second.tokenId, 'Добавить в бой');
      await eventually(
        'пункт меню добавляет токен под мышью',
        totals,
        (it) => second.actorId in it,
      );

      // Босс-бар
      await gm.menu(rat.tokenId, 'Показать босс-бар');
      await eventually(
        'мастер видит здоровье босса',
        () => textOf(gm, '.qol-boss'),
        (it) => /20\s*\/\s*20/.test(it),
      );
      await eventually(
        'игрок видит босс-бар',
        () => textOf(player, '.qol-boss'),
        (it) => it?.includes('Босс'),
      );
      check('чисел и имени игрок не видит', !/\d|Крыса/.test(await textOf(player, '.qol-boss')));
      // Имя подтверждают клавишей Enter: поле закрывается и само снова не открывается.
      await gm.eval(`document.querySelector('.qol-boss__name').click()`);
      await eventually(
        'поле имени в фокусе',
        () => gm.eval(`document.activeElement?.closest('.qol-boss') !== null`),
        Boolean,
      );
      await gm.key('Enter');
      await eventually(
        'игрок видит имя босса',
        () => textOf(player, '.qol-boss'),
        (it) => it?.includes('Крыса'),
      );
      check('поле имени закрылось', (await count(gm, '.qol-boss input')) === 0);
      check(
        'фокус вернулся на имя',
        await gm.eval(`document.activeElement?.classList.contains('qol-boss__name') === true`),
      );
      await gm.press('Убрать босс-бар');
      for (const [who, user] of both) {
        await eventually(
          `босс-бар убран, ${who}`,
          () => count(user, '.qol-boss'),
          (it) => it === 0,
        );
      }

      // Пятна крови
      const stains = (user) =>
        user.eval(`globalThis.__vttgBridge.api.scene.floors.getFloors(${JSON.stringify(sceneId)})
        .flatMap(({ moduleData }) => Object.values(moduleData ?? {}).flatMap((it) => it?.blood ?? [])).length`);
      const clear = async (title) => {
        await gm.press('Убрать пятна крови со сцены');
        for (const [who, user] of both)
          await eventually(
            `${title}, ${who}`,
            () => stains(user),
            (it) => it === 0,
          );
      };
      await clear('пятен нет');
      await hurt(5);
      for (const [who, user] of both)
        await eventually(
          `удар оставил пятно, ${who}`,
          () => stains(user),
          (it) => it === 1,
        );
      await hurt(12);
      await delay(700);
      check('лечение пятна не добавляет', (await stains(gm)) === 1, await stains(gm));

      // Убрать выбывших. По умолчанию только из боя, а проверяем и удаление со сцены.
      const REMOVAL = ['Боевая магия', 'Уборка выбывших', 'Что убирать'];
      await setChoice(gm, ...REMOVAL, 'scene', (was) =>
        onTidy('что убирать', ({ gm: master }) => setChoice(master, ...REMOVAL, was)),
      );
      await hurt(0);
      await gm.press('Убрать выбывших из боя и со сцены: 1');
      check('без второго нажатия токен на месте', rat.actorId in (await totals()));
      await delay(700);
      await gm.press('Нажмите ещё раз, чтобы удалить токены: 1');
      await eventually('выбывшая крыса ушла из боя', totals, (it) => !(rat.actorId in it));
      check('остальные остались', Object.keys(await totals()).length === 2, await totals());
      for (const [who, user] of both) {
        await eventually(
          `токен крысы ушёл со сцены, ${who}`,
          () => placeOf(user, rat.tokenId),
          (it) => it === ',',
        );
      }
      // Списка существ в API нет, смотрим в панель.
      await gm.press('Существа');
      await eventually('само существо осталось', () => shows(gm, '[тест] Крыса'), Boolean);
      await clear('кнопка убрала пятна');

      // Отряд: пункт меню в списке существ, щелчок по карте, бой
      const copies = (user = gm) => listCopies(user, '[тест] Вожак');
      onTidy('отряд', async ({ gm: master }) => {
        for (const { id } of await copies(master)) await master.call('creatures.remove', id);
      });
      const { hitPoints, ...sheet } = creature(20);
      const formula = '1d1+4';
      // Своё имя: другие крысы в списке могли остаться от прошлых проверок.
      await gm.call('creatures.update', sampleId, {
        name: '[тест] Вожак',
        system: { ...sheet, hitPoints: { ...hitPoints, formula } },
      });
      await eventually('новое имя в списке', () => shows(gm, '[тест] Вожак'), Boolean);
      const openSquad = async () => {
        await pickFromList(gm, '[тест] Вожак', 'Поставить отряд');
        await eventually(
          'плашка отряда открыта',
          () => count(gm, '.qol-squad'),
          (it) => it === 1,
        );
      };
      await gm.eval(`sessionStorage.removeItem('wondersalmon-grimoire:squad-count')`);
      await openSquad();
      check('плашка показывает формулу хитов', (await textOf(gm, '.qol-squad')).includes('1к1+4'));
      await gm.key('Escape');
      await eventually(
        'Escape убирает плашку',
        () => count(gm, '.qol-squad'),
        (it) => it === 0,
      );
      await openSquad();
      await gm.press('Меньше');
      await gm.press('Меньше');
      await gm.press('Скрыть');
      await gm.click(600, 350);
      await eventually(
        'три копии с номерами',
        async () =>
          (await copies())
            .map(({ name }) => name)
            .sort()
            .join(),
        (it) => it === '[тест] Вожак 1,[тест] Вожак 2,[тест] Вожак 3',
      );
      check(
        'хиты по формуле',
        (await copies()).every(({ max }) => max === 5),
        await copies(),
      );
      const ids = (await copies()).map(({ id }) => id);
      await eventually(
        'весь отряд в бою с инициативой',
        async () => {
          const rolled = await gm.eval(`globalThis.__vttgBridge.api.combat.getEncounter().entries
        .filter(({ hasRolled }) => hasRolled).map(({ actorId }) => actorId).join()`);
          return ids.filter((id) => rolled.split(',').includes(id)).length;
        },
        (it) => it === 3,
      );
      const own = async (user) =>
        (await user.state()).tokens.filter(({ actorId }) => ids.includes(actorId));
      check('мастер видит три токена', (await own(gm)).length === 3);
      check(
        'скрытых токенов игрок не видит',
        (await own(player)).every(({ hidden }) => hidden),
        await own(player),
      );
      await gm.press('Существа');
    },
  );
