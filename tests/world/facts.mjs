// Как ведёт себя сам VTTG там, где план исправлений опирался на догадку. Не проверка
// модуля: ответы печатаются, решать по ним вам. Как запускать — в README.md этой папки.
import { setTimeout as delay } from 'node:timers/promises';
import { withTable } from './stage.mjs';

export const timeout = 200;

const json = JSON.stringify;
/** Данные этажа лежат по id модуля, а API мы берём у моста. */
const OWNER = 'vttg-bridge';

export default (table) =>
  withTable(
    table,
    async ({ gm, check, onTidy, sceneId, hero, rat, second }) => {
      const answers = {};
      const ask = (code) =>
        gm.eval(`await (async () => {
          const { api } = globalThis.__vttgBridge;
          const settle = async (action) => {
            try {
              return { ok: (await action()) ?? null };
            } catch (error) {
              return { error: error.message };
            }
          };
          ${code}
        })()`);

      // 2.4: что возвращает moduleData.set при том же значении?
      answers['moduleData.set: новое, то же, другое, удаление'] = await ask(`
        const target = { kind: 'token', id: ${json(hero.tokenId)}, sceneId: ${json(sceneId)} };
        const set = (value) => settle(() => api.moduleData.set(target, 'probe', value));
        return [
          await set({ value: 1 }),
          await set({ value: 1 }),
          await set({ value: 2 }),
          await settle(() => api.moduleData.delete(target, 'probe')),
        ];
      `);

      // 3.2: последней остаётся последняя отправленная запись этажа?
      onTidy('данные этажа', ({ gm: master }) =>
        master.eval(
          `await globalThis.__vttgBridge.api.scene.floors.update(${json(sceneId)}, 'base', { moduleData: { [${json(OWNER)}]: null } })`,
        ),
      );
      answers['floors.update: порядок ответов и что осталось'] = await ask(`
        const order = [];
        await Promise.all(Array.from({ length: 20 }, async (_, index) => {
          const { error } = await settle(() =>
            api.scene.floors.update(${json(sceneId)}, 'base', { moduleData: { [${json(OWNER)}]: { probe: index } } }));
          order.push(error ?? index);
        }));
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const [floor] = api.scene.floors.getFloors(${json(sceneId)});
        return { order, left: floor?.moduleData?.[${json(OWNER)}]?.probe ?? null };
      `);

      // 3.7: перерисовываются ли все токены, перенесённые разом? Плавный перенос и
      // мгновенный ведут себя по-разному. Мгновенный последним: он портит рисунок.
      const tokens = [hero, rat, second];
      const home = [
        [225, 225],
        [425, 225],
        [425, 425],
      ];
      const look = async () => {
        const places = [];
        for (const { tokenId } of tokens) places.push(await gm.look(tokenId));
        return places;
      };
      const before = await look();
      const drawn = [];
      for (const [animate, shift] of [
        [true, 100],
        [true, 0],
        [false, 100],
        [false, 0],
      ]) {
        await ask(`
          const places = ${json(
            home.map(([x, y], index) => [tokens[index].tokenId, { x: x + shift, y: y + shift }]),
          )};
          for (const [id, place] of places) api.tokens.move(${json(sceneId)}, id, place, { animate: ${animate} });
        `);
        await delay(2500);
        const after = await look();
        drawn.push({
          animate,
          ждём: shift,
          видим: after.map(({ x, scale }, index) => Math.round((x - before[index].x) / scale)),
        });
      }
      answers['tokens.move подряд: сдвиг рисунка каждого токена в точках сцены'] = drawn;

      // 1.6: что приходит, если второй раз начать бой до ответа на первый? Напоследок:
      // withTable считает своим только бой, начатый через call.
      onTidy('бой', async ({ gm: master }) => {
        if (!(await master.state()).combat?.isActive) return;
        await master.call('combat.end');
        await master.wait('!api.combat.getEncounter()?.isActive');
      });
      const { lastEvent } = await gm.state();
      const starts = await ask(`
        return Promise.all([settle(() => api.combat.start()), settle(() => api.combat.start())]);
      `);
      await delay(2000);
      const events = await gm.events({ name: 'combat', after: lastEvent });
      answers['combat.start дважды: ответы и события'] = {
        starts,
        events: events.map(({ name, args }) => [name, args[0]?.id ?? null]),
      };

      console.log(JSON.stringify(answers, null, 2));
      check('ответы получены', Object.keys(answers).length === 4, Object.keys(answers));
    },
    120,
  );
