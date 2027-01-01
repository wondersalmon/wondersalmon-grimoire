// Интерфейс: заметки из чата, отряд с клавиатуры, окно настроек. Как запускать — в README.md.
import { setTimeout as delay } from 'node:timers/promises';
import {
  closeSettings,
  count,
  listCopies,
  openSettings,
  pickFromList,
  setFeature,
  setPaused,
  shapesOf,
  withTable,
} from './stage.mjs';

export const timeout = 220;

const NOTE = 'Из чата';
const CREATURE = '[тест] Вожак';
/** Цвет прицела отряда из src/squad/index.ts. */
const AIM = 0xff8a70;
const json = JSON.stringify;

export default (table) =>
  withTable(
    table,
    async ({ gm, player, check, eventually, onTidy, sceneId, hero, rat, sampleId, before }) => {
      // Заметки из чата: два быстрых сохранения подряд не теряют строк.
      const words = `проба${Date.now().toString(36)}`;
      const readNote = (user) =>
        user.eval(`(() => {
          const { api } = globalThis.__vttgBridge;
          const mine = api.scene.getLoggedUserId();
          return api.journal.getNotes()
            .filter((it) => it.title === ${json(NOTE)} && it.authorId === mine)
            .map(({ id, isHidden, pages }) => ({ id, isHidden, text: pages.map(({ content }) => content).join('\\n') }));
        })()`);
      /** Нажимает «В журнал» под сообщениями с этими словами, все разом. */
      const saveMessages = (user, texts) =>
        user.eval(`(() => {
          const buttons = [...document.querySelectorAll('button')].filter(
            (it) => it.textContent.trim() === 'В журнал',
          );
          const messageOf = (button) => {
            let node = button.parentElement;
            while (node && node.textContent.trim() === 'В журнал') node = node.parentElement;
            return node?.textContent ?? '';
          };
          const found = ${json(texts)}.map((text) => buttons.find((it) => messageOf(it).includes(text)));
          found.forEach((it) => it?.click());
          return found.filter(Boolean).length;
        })()`);
      const linesOf = (note, text) => (note?.text ?? '').split(text).length - 1;

      for (const [who, user] of [
        ['мастер', gm],
        ['игрок', player],
      ]) {
        const hadNote = (await readNote(user)).length > 0;
        const texts = [`${words} первая ${who}`, `${words} вторая ${who}`];
        onTidy(`запись «${NOTE}», ${who}`, async (users) => {
          if (!hadNote) {
            // Запись игрока удаляет мастер: ему видны и чужие скрытые.
            await users.gm.eval(`await (async () => {
              const { journal } = globalThis.__vttgBridge.api;
              const remove = journal.deleteNote ?? journal.removeNote;
              for (const { id, pages } of journal.getNotes()) {
                if (pages.some(({ content }) => content?.includes(${json(texts[0])}))) await remove(id);
              }
            })()`);
            return;
          }
          // Запись была и до нас: убираем из неё только свои строки.
          await (user === gm ? users.gm : users.player).eval(`await (async () => {
            const { journal } = globalThis.__vttgBridge.api;
            for (const { id, title, pages } of journal.getNotes()) {
              if (title !== ${json(NOTE)}) continue;
              for (const page of pages) {
                const lines = (page.content ?? '').split('\\n\\n');
                const left = lines.filter((it) => !it.includes(${json(words)}) || !it.includes(${json(who)}));
                if (left.length === lines.length) continue;
                const outcome = await journal.updatePage(id, page.id, { content: left.join('\\n\\n') });
                if (!outcome.ok) throw new Error('Строки теста остались в журнале: ' + outcome.reason);
              }
            }
          })()`);
        });
        for (const text of texts) {
          await user.say(text);
          await eventually(
            `сообщение в чате, ${who}`,
            () => user.eval(`document.body.innerText.includes(${json(text)})`),
            Boolean,
          );
        }
        check(`у обоих сообщений есть кнопка, ${who}`, (await saveMessages(user, texts)) === 2);
        await eventually(
          `обе строки в одной записи, ${who}`,
          async () => {
            const notes = await readNote(user);
            return notes.length === 1 && texts.map((it) => linesOf(notes[0], it)).join();
          },
          (it) => it === '1,1',
          15,
        );
        check(`запись скрыта, ${who}`, (await readNote(user))[0]?.isHidden === true);
        await saveMessages(user, [texts[0]]);
        await delay(2000);
        const again = linesOf((await readNote(user))[0], texts[0]);
        check(`повторное нажатие строку не добавляет, ${who}`, again === 1, again);
      }

      // Отряд с клавиатуры, в том числе на паузе.
      onTidy('пауза', ({ gm: master }) => setPaused(master, before.paused));
      onTidy('отряд', async ({ gm: master }) => {
        for (const { id } of await listCopies(master, CREATURE))
          await master.call('creatures.remove', id);
      });
      // Боя здесь быть не должно. Начался по ошибке — без этого уборка стола откажет.
      onTidy('бой', async ({ gm: master }) => {
        if (!(await master.state()).combat?.isActive) return;
        await master.call('combat.end');
        await master.wait('!api.combat.getEncounter()?.isActive');
      });
      onTidy('плашка отряда', async ({ gm: master }) => {
        if ((await count(master, '.qol-squad')) > 0) await master.press('Отменить');
      });
      await gm.call('creatures.update', sampleId, { name: CREATURE });
      await gm.press('Существа');
      await eventually(
        'существо в списке',
        () =>
          gm.eval(
            `[...document.querySelectorAll('h3')].some((it) => it.textContent.trim() === ${json(CREATURE)} && it.offsetParent)`,
          ),
        Boolean,
      );
      await setPaused(gm, true);

      // Панель выделенного токена не закрывает плашку, ячейки в один ряд и в два.
      const opened = (it) => it === 1;
      await gm.select(hero.tokenId);
      await pickFromList(gm, CREATURE, 'Поставить отряд');
      await eventually('плашка при выделенном токене', () => count(gm, '.qol-squad'), opened);
      const view = await gm.eval('[innerWidth, innerHeight]');
      onTidy('размер окна', ({ gm: master }) => master.size(...view));
      for (const width of [1440, 1100]) {
        await gm.size(width, 800);
        await delay(700);
        const gap = await gm.eval(`(() => {
          const panel = document.querySelector('.selected-entity-panel');
          const bar = document.querySelector('.qol-squad');
          return panel && bar.getBoundingClientRect().bottom - panel.getBoundingClientRect().top;
        })()`);
        check(`плашка выше панели токена, ширина ${width}`, gap !== null && gap <= 0, gap);
      }
      await gm.size(...view);
      await gm.press('Отменить');
      await gm.eval('document.activeElement?.blur()');
      await gm.key('Escape');
      await delay(500);

      await gm.eval(`sessionStorage.removeItem('wondersalmon-grimoire:squad-count')`);
      await pickFromList(gm, CREATURE, 'Поставить отряд');
      await eventually(
        'плашка открыта',
        () => count(gm, '.qol-squad'),
        (it) => it === 1,
      );
      // `press` не нажмёт закрытую кнопку: заодно видно, что пауза плашку не прячет.
      for (let left = 5; left > 1; left--) await gm.press('Меньше');
      const isFighting = await gm.eval(
        `[...document.querySelectorAll('.qol-squad .qol-toggle')].at(-1).getAttribute('aria-pressed')`,
      );
      if (isFighting === 'true') await gm.press('В бой');
      // Стрелки ловит сцена, а не кнопка плашки.
      await gm.eval('document.activeElement?.blur()');
      const aim = async () => (await shapesOf(gm, hero.tokenId, AIM))[0] ?? null;
      const press = async (key) => {
        await gm.key(key);
        await delay(200);
        return aim();
      };
      const start = await press('ArrowRight');
      check('стрелка показывает прицел', start !== null);
      const right = await press('ArrowRight');
      const down = await press('ArrowDown');
      const near = (value, wanted) => Math.abs(value - wanted) <= 1;
      check(
        'вправо — на клетку',
        start && right && near(right.x - start.x, 50) && near(right.y, start.y),
        [start, right],
      );
      check(
        'вниз — на клетку',
        right && down && near(down.y - right.y, 50) && near(down.x, right.x),
        [right, down],
      );
      await gm.key('Enter');
      await eventually(
        'Enter ставит одного',
        async () => (await listCopies(gm, CREATURE)).map(({ name }) => name).join(),
        (it) => it === `${CREATURE} 1`,
      );
      check('плашка закрылась', (await count(gm, '.qol-squad')) === 0);
      // Бой модуль начинает после расстановки, когда ответит сервер.
      await delay(2000);
      check('бой не начался', !(await gm.state()).combat?.isActive);
      const [copy] = await listCopies(gm, CREATURE);
      await eventually(
        'токен встал под прицел',
        async () => {
          const token = (await gm.state()).tokens.find(({ actorId }) => actorId === copy?.id);
          return token && down && Math.max(Math.abs(token.x - down.x), Math.abs(token.y - down.y));
        },
        (it) => typeof it === 'number' && it < 25,
      );
      await gm.press('Существа');

      // Окно настроек: выключенная функция уходит сразу, оформление сбрасывается.
      const TABLE = 'Бытовая магия';
      /** Жребий бросают хотя бы между двумя, а Escape выделение снимает. */
      const hasItem = async () => {
        await gm.select(hero.tokenId, rat.tokenId);
        return (await gm.menu(hero.tokenId)).includes('Выбрать случайно');
      };
      await setFeature(gm, TABLE, 'Жребий', true, (wasOn) =>
        onTidy('Жребий', ({ gm: master }) => setFeature(master, TABLE, 'Жребий', wasOn)),
      );
      check('включённая функция даёт пункт меню', await hasItem());
      await setFeature(gm, TABLE, 'Жребий', false);
      check('выключенная его убирает', !(await hasItem()));
      await setFeature(gm, TABLE, 'Жребий', true);
      check('включённая снова возвращает', await hasItem());

      const LOOK = `document.querySelector('.qol-feature__look')`;
      const chosen = (user) =>
        user.eval(`[...${LOOK}.querySelectorAll('select')].map((it) => it.selectedIndex)`);
      const openLook = async (user) => {
        await openSettings(user);
        await user.press('Боевая магия');
        await user.press('Настроить: Кольцо хода');
        await user.wait(LOOK, 5);
      };
      const choose = (user, indexes) =>
        user.eval(`await (async () => {
          for (const [at, index] of ${json(indexes)}.entries()) {
            const field = ${LOOK}.querySelectorAll('select')[at];
            if (field.selectedIndex === index) continue;
            field.selectedIndex = index;
            field.dispatchEvent(new Event('change', { bubbles: true }));
            await new Promise((done) => setTimeout(done, 700));
          }
        })()`);
      await openLook(gm);
      const look = await chosen(gm);
      onTidy('оформление кольца', async ({ gm: master }) => {
        // Окно открываем заново: так видно сохранённое, а не набранное.
        await closeSettings(master);
        await openLook(master);
        await choose(master, look);
        await closeSettings(master);
      });
      await choose(
        gm,
        look.map(() => 1),
      );
      await gm.press('По умолчанию');
      await eventually(
        'оформление сбросилось целиком',
        () => chosen(gm),
        (it) => it.length > 0 && it.every((index) => index === 0),
      );
      await closeSettings(gm);

      check(
        'игрок остался на сцене',
        (await player.state()).scene?.id === sceneId,
        (await player.state()).scene?.id,
      );
    },
    150,
  );
