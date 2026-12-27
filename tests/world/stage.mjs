// Общее для сценариев: стол с временными участниками, который убирает за собой.
import { setTimeout as delay } from 'node:timers/promises';

const json = JSON.stringify;
/** Секунд на сам сценарий. Меньше `timeout` сценариев, чтобы осталось время на уборку. */
const PLAY_LIMIT = 120;
const ABILITIES = ['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma'];

/** Без `abilities` D&D 5e не отдаёт VTTG здоровье существа. */
export const creature = (current, max = 20) => ({
  size: 'medium',
  type: 'beast',
  abilities: Object.fromEntries(ABILITIES.map((name) => [name, 10])),
  hitPoints: { current, max, temp: 0 },
});

/**
 * Готовит стол, проводит сценарий и убирает за собой: токены, участников, сообщения чата.
 * На сцене герой игрока и две крысы, все в 200 точках друг от друга.
 */
export async function withTable({ gm, player, fixture, check, eventually }, play) {
  const before = await gm.state();
  const authors = [before.user.id, (await player.state()).user.id];
  const extraTidy = [];
  let isOver = false;
  // После истечения времени брошенный сценарий не должен мешать уборке своими действиями.
  const guard = (user) =>
    Object.fromEntries(
      Object.entries(user).map(([name, action]) => [
        name,
        async (...args) => {
          if (isOver) throw new Error('Время сценария вышло');
          return action(...args);
        },
      ]),
    );
  const seenEvent = before.lastEvent;
  const scene = { scene: 'Сценарии', width: 1000, height: 800 };
  const made = {};
  try {
    const { user } = await player.state();
    made.rat = (await gm.call('creatures.create', { name: '[тест] Крыса', system: creature(20) })).id;
    made.hero = (
      await gm.call('actors.create', {
        name: '[тест] Герой',
        system: { ...creature(10, 10), type: undefined },
        ownerIds: [user.id],
      })
    ).id;
    await gm.wait(`api.scene.getAllActors().some(({ id }) => id === ${json(made.hero)})`);
    // Вторая сцена нужна, чтобы уйти с первой и вернуться.
    const { sceneId: neighborId } = await fixture({ ...scene, scene: 'Соседняя сцена', tokens: [] });
    const { sceneId, tokens } = await fixture({
      ...scene,
      tokens: [
        { actor: made.hero, x: 225, y: 225 },
        { creatureId: made.rat, x: 425, y: 225 },
        { creatureId: made.rat, x: 425, y: 425 },
      ],
    });
    await player.call('scene.openScene', sceneId);
    await player.wait(
      `api.scene.getCurrentScene()?.id === ${json(sceneId)} && api.scene.getCurrentScene().tokens.length === 3`,
    );
    const [hero, rat, second] = ['[тест] Герой', made.rat, `${made.rat} #2`].map((key) => tokens[key]);
    const work = play({
      gm: guard(gm),
      player: guard(player),
      check,
      eventually,
      sceneId,
      neighborId,
      hero,
      rat,
      second,
      /** Крыса из списка существ. У токенов на сцене свои копии. */
      sampleId: made.rat,
      before,
      /** Своя уборка сценария: выполнится и после сбоя. */
      onTidy: (what, action) => extraTidy.push([what, action]),
    });
    const timer = new AbortController();
    const limit = delay(PLAY_LIMIT * 1000, undefined, { signal: timer.signal }).then(() => {
      throw new Error(`Сценарий не уложился в ${PLAY_LIMIT} с`);
    });
    try {
      await Promise.race([work, limit]);
    } finally {
      timer.abort();
      limit.catch(() => {});
    }
  } finally {
    isOver = true;
    // Сбой одного шага не должен оставить в мире остальное.
    const tidy = async (what, action) => {
      try {
        await action();
      } catch (error) {
        check(`уборка: ${what}`, false, error.message);
      }
    };
    for (const [what, action] of extraTidy) await tidy(what, () => action({ gm, player }));
    // Чужой бой `fixture` не тронет: подготовка стола не началась бы, если бы он уже шёл.
    await tidy('бой', async () => {
      if ((await gm.state()).combat?.isActive) await gm.call('combat.end');
      await gm.wait('!api.combat.getEncounter()?.isActive');
    });
    await tidy('токены', () => fixture({ ...scene, tokens: [] }));
    if (made.hero) await tidy('герой', () => gm.call('actors.remove', made.hero));
    if (made.rat) await tidy('крыса', () => gm.call('creatures.remove', made.rat));
    await tidy('чат', async () => {
      // По имени события ищутся по части, а писать в чат во время сценария могли и другие.
      const messages = (await gm.events({ name: 'chat:message', after: seenEvent })).filter(
        ({ name, args }) => name === 'chat:message' && authors.includes(args[0].authorId),
      );
      for (const { args } of messages) await tidy('сообщение чата', () => gm.call('chat.deleteMessage', args[0].id));
    });
    if (before.scene) await tidy('сцена', () => gm.call('scene.openScene', before.scene.id));
  }
  check('стол убран', !(await gm.call('scene.getAllActors')).some(({ name }) => name.startsWith('[тест]')));
}

export const count = (user, selector) => user.eval(`document.querySelectorAll(${json(selector)}).length`);
export const textOf = (user, selector) =>
  user.eval(`document.querySelector(${json(selector)})?.innerText ?? null`);
/** Виден ли текст где-нибудь на странице, например в уведомлении. */
export const shows = (user, text) => user.eval(`document.body.innerText.includes(${json(text)})`);

/** Нарисовала ли функция модуля что-нибудь на токене. Id модуля не важен: он меняется. */
export async function isDrawn(user, { tokenId }, feature) {
  const { decorations } = await user.look(tokenId);
  const found = Object.entries(decorations).find(([name]) => name.endsWith(`:${feature}`));
  if (!found) throw new Error(`Функция «${feature}» выключена, или модуль не установлен`);
  return found[1] > 0;
}

/** Нажимает родную кнопку паузы, если мир не в нужном состоянии. Подписи у неё нет, только значок. */
export async function setPaused(gm, isPaused) {
  if ((await gm.state()).paused === isPaused) return;
  const icon = isPaused ? 'M6 6a1 1 0 0 1 1-1h2' : 'M7 4v16l13-8';
  await gm.eval(`document.querySelector('.hud-rail button path[d^="${icon}"]').closest('button').click()`);
  await gm.wait(`globalThis.__VTTHost['@/stores/worldStore'].useWorldStore().isGamePaused === ${isPaused}`, 5);
}

export async function placeOf(user, tokenId) {
  const { tokens } = await user.state();
  const { x, y } = tokens.find(({ id }) => id === tokenId) ?? {};
  return [x, y].join();
}
