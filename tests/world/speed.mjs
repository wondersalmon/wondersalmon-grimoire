// Замер скорости на 50 и 100 токенах. Не проверка: сравнивайте отчёты двух сборок.
// Как запускать — в README.md этой папки.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { creature, withTable } from './stage.mjs';

/** Установка сотни токенов и их уборка идут по одному. */
export const timeout = 900;

const COUNTS = [50, 100];
const REPEATS = 5;
/** Сколько токенов едет разом. */
const GROUP = 20;
/** Сколько смотрим на кадры после действия, мс. */
const WINDOW = 2500;
const json = JSON.stringify;

/** Выполняется на странице: считает кадры и долгие задачи, пока идёт действие. */
async function record({ window: duration, code }) {
  const { api } = globalThis.__vttgBridge;
  const frames = [];
  const tasks = [];
  const observer = new PerformanceObserver((list) => {
    for (const { duration: time } of list.getEntries()) tasks.push(time);
  });
  observer.observe({ type: 'longtask' });
  const start = performance.now();
  let last = start;
  // Действие запускаем вместе с замером, иначе первые кадры пропадут.
  if (code) new Function('api', code)(api);
  const actionTime = performance.now() - start;
  await new Promise((done) => {
    const step = (now) => {
      frames.push(now - last);
      last = now;
      if (now - start < duration) requestAnimationFrame(step);
      else done();
    };
    requestAnimationFrame(step);
  });
  tasks.push(...observer.takeRecords().map((it) => it.duration));
  observer.disconnect();
  frames.sort((a, b) => a - b);
  return {
    frames: frames.length,
    p95: frames[Math.floor(frames.length * 0.95)],
    worst: frames.at(-1),
    longTasks: tasks.reduce((sum, it) => sum + it, 0),
    action: actionTime,
  };
}

const median = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
const summarize = (runs) =>
  Object.fromEntries(
    Object.keys(runs[0]).map((key) => [
      key,
      Math.round(median(runs.map((it) => it[key])) * 10) / 10,
    ]),
  );

export default (table) =>
  withTable(
    table,
    async ({ gm, player, check, sceneId, hero, rat, sampleId }) => {
      const measure = (user, code) =>
        user.eval(`await (${record})(${json({ window: WINDOW, code })})`);
      const results = [];
      /** `act(номер)` — код действия на странице мастера. Игрок в это время только смотрит. */
      const compare = async (tokens, action, act, restore) => {
        const runs = { gm: [], player: [] };
        for (let index = 0; index < REPEATS; index++) {
          const [ours, theirs] = await Promise.all([
            measure(gm, act(index)),
            measure(player, null),
          ]);
          runs.gm.push(ours);
          runs.player.push(theirs);
          await restore?.();
          await delay(700);
        }
        for (const [role, list] of Object.entries(runs))
          results.push({ tokens, action, role, ...summarize(list) });
      };

      // Бой идёт: кольцо хода, путь и напоминания тоже работают.
      await gm.call('combat.start');
      await gm.wait('api.combat.getEncounter()?.isActive');
      await gm.call('combat.add', [hero.actorId, rat.actorId]);
      await gm.wait('api.combat.getEncounter().entries.length === 2');
      await delay(1000);
      await gm.call('combat.nextTurn');

      const placed = [];
      let total = 3;
      for (const tokens of COUNTS) {
        for (; total < tokens; total++) {
          const index = total - 3;
          const place = { x: 25 + (index % 19) * 50, y: 475 + Math.floor(index / 19) * 50 };
          const copy = await gm.call('tokens.placeCopy', sceneId, {
            creatureId: sampleId,
            ...place,
          });
          placed.push({ ...copy, ...place });
        }
        const isReady = `api.scene.getCurrentScene().tokens.length === ${tokens}`;
        await gm.wait(isReady, 30);
        await player.wait(isReady, 30);
        await delay(3000);

        await compare(tokens, 'покой', () => null);
        const group = placed.slice(0, GROUP);
        await compare(tokens, `движение ${GROUP} токенов`, (index) => {
          // Туда и обратно: после чётного числа шагов группа стоит на месте.
          const shift = index % 2 === 0 ? -150 : 0;
          const moves = group.map(({ tokenId, x, y }) => [tokenId, { x, y: y + shift }]);
          return `for (const [id, place] of ${json(moves)}) api.tokens.move(${json(sceneId)}, id, place);`;
        });
        for (const { tokenId, x, y } of group)
          await gm.call('tokens.move', sceneId, tokenId, { x, y });
        await delay(1500);
        // Больше половины здоровья: пятно крови исказило бы первый удар.
        const { creatureId } = placed[0];
        await compare(
          tokens,
          'один удар',
          () => `api.creatures.update(${json(creatureId)}, ${json({ system: creature(15) })});`,
          () => gm.call('creatures.update', creatureId, { system: creature(20) }),
        );
      }

      const root = join(import.meta.dirname, '../..');
      const client = readFileSync(join(root, 'dist/wondersalmon-grimoire/client.js'));
      const info = {
        time: new Date().toISOString(),
        browser: await gm.eval('navigator.userAgent'),
        // Отпечаток сборки в dist. Совпадает с миром, если перед замером её туда поставили.
        build: createHash('sha256').update(client).digest('hex').slice(0, 12),
        // По нему видно, на каком модуле шёл замер. Пусто — модуль выключен.
        features: Object.keys((await gm.look(hero.tokenId)).decorations),
        results,
      };
      const dir = join(root, 'vttg-report');
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `speed-${info.time.replace(/[:.]/g, '-')}.json`);
      writeFileSync(file, JSON.stringify(info, null, 2));
      console.table(results);
      console.log(`Отчёт: ${file}`);
      check(
        'кадры шли у обоих',
        results.every(({ frames }) => frames > 10),
        results.map(({ frames }) => frames),
      );
    },
    600,
  );
