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
export async function withTable(
  { gm, player, fixture, check, eventually },
  play,
  /** Секунд на сам сценарий. Держите меньше его `timeout`: остаток уйдёт на уборку. */
  playLimit = PLAY_LIMIT,
) {
  const before = await gm.state();
  // До первого изменения в мире: иначе уборка завершила бы чужой бой.
  if (before.combat?.isActive) {
    throw new Error('В мире уже идёт бой. Закончите его сами и запустите сценарий ещё раз');
  }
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
  /** С какого события идёт сценарий. `null` — до него не дошло. */
  let playedFrom = null;
  /** Сообщения сценария: кто написал и после какого события. */
  const said = [];
  /** Бой сценария. Любой другой — чужой. */
  let ownCombatId = null;
  /** Запоминает, что сценарий сделал сам: только это уборка и тронет. */
  const track = (user, authorId) => ({
    ...user,
    async say(...args) {
      said.push({ authorId, after: (await gm.state()).lastEvent });
      return user.say(...args);
    },
    async call(name, ...args) {
      const result = await user.call(name, ...args);
      if (name === 'combat.start') {
        await gm.wait('!!api.combat.getEncounter()?.isActive');
        ownCombatId = (await gm.state()).combat?.id ?? null;
      }
      return result;
    },
  });
  const scene = { scene: 'Сценарии', width: 1000, height: 800 };
  const made = {};
  try {
    const { user } = await player.state();
    made.rat = (
      await gm.call('creatures.create', { name: '[тест] Крыса', system: creature(20) })
    ).id;
    made.hero = (
      await gm.call('actors.create', {
        name: '[тест] Герой',
        system: { ...creature(10, 10), type: undefined },
        ownerIds: [user.id],
      })
    ).id;
    await gm.wait(`api.scene.getAllActors().some(({ id }) => id === ${json(made.hero)})`);
    // Вторая сцена нужна, чтобы уйти с первой и вернуться.
    const { sceneId: neighborId } = await fixture({
      ...scene,
      scene: 'Соседняя сцена',
      tokens: [],
    });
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
    const [hero, rat, second] = ['[тест] Герой', made.rat, `${made.rat} #2`].map(
      (key) => tokens[key],
    );
    playedFrom = (await gm.state()).lastEvent;
    const work = play({
      gm: guard(track(gm, authors[0])),
      player: guard(track(player, authors[1])),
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
    const limit = delay(playLimit * 1000, undefined, { signal: timer.signal }).then(() => {
      throw new Error(`Сценарий не уложился в ${playLimit} с`);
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
    if (ownCombatId !== null) {
      await tidy('бой', async () => {
        const { combat } = await gm.state();
        if (!combat?.isActive || combat.id !== ownCombatId) return;
        await gm.call('combat.end');
        await gm.wait('!api.combat.getEncounter()?.isActive');
      });
    }
    // При чужом бое `fixture` откажется сама.
    await tidy('токены', () => fixture({ ...scene, tokens: [] }));
    if (made.hero) await tidy('герой', () => gm.call('actors.remove', made.hero));
    if (made.rat) await tidy('крыса', () => gm.call('creatures.remove', made.rat));
    if (playedFrom !== null) {
      await tidy('чат', async () => {
        // По имени события ищутся по части, поэтому сверяем его целиком.
        const list = async (after) =>
          (await gm.events({ name: 'chat:message', after }))
            .filter(
              ({ name, args }) => name === 'chat:message' && authors.includes(args[0].authorId),
            )
            .map(({ args }) => args[0]);
        const own = new Set();
        // Написанное руками под теми же учётными записями остаётся: своё — первое после отправки.
        for (const { authorId, after } of said) {
          const message = (await list(after)).find(
            (it) => it.authorId === authorId && it.type === 'text' && !own.has(it.id),
          );
          if (message) own.add(message.id);
        }
        // Броски инициативы пишет VTTG. Отличить их от бросков руками в то же время нельзя.
        for (const { id, type } of await list(playedFrom)) if (type !== 'text') own.add(id);
        for (const id of own) await tidy('сообщение чата', () => gm.call('chat.deleteMessage', id));
      });
    }
    if (before.scene) await tidy('сцена', () => gm.call('scene.openScene', before.scene.id));
  }
  check(
    'стол убран',
    !(await gm.call('scene.getAllActors')).some(({ name }) => name.startsWith('[тест]')),
  );
}

export const count = (user, selector) =>
  user.eval(`document.querySelectorAll(${json(selector)}).length`);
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
  await gm.eval(
    `document.querySelector('.hud-rail button path[d^="${icon}"]').closest('button').click()`,
  );
  await gm.wait(
    `globalThis.__VTTHost['@/stores/worldStore'].useWorldStore().isGamePaused === ${isPaused}`,
    5,
  );
}

export async function placeOf(user, tokenId) {
  const { tokens } = await user.state();
  const { x, y } = tokens.find(({ id }) => id === tokenId) ?? {};
  return [x, y].join();
}

/** Правая кнопка по существу в открытом списке «Существа» и пункт его меню. */
export async function pickFromList(gm, name, item) {
  const [x, y] = await gm.eval(`(() => {
    const names = [...document.querySelectorAll('h3')].filter(
      (it) => it.textContent.trim() === ${json(name)} && it.offsetParent,
    );
    const { left, top } = names.at(-1).getBoundingClientRect();
    return [Math.round(left + 20), Math.round(top + 10)];
  })()`);
  await gm.click(x, y, 'right');
  await delay(500);
  await gm.press(item);
}

/** Копии существа с номерами: «Имя 1», «Имя 2». Списка существ в API нет, берём стор. */
export const listCopies = (gm, name) =>
  gm.eval(`globalThis.__VTTHost['@/stores/worldStore'].useWorldStore().currentWorld.creatures
    .filter((it) => it.name.replace(/ \\d+$/, '') === ${json(name)} && it.name !== ${json(name)})
    .map(({ id, name, system }) => ({ id, name, max: system.hitPoints.max }))`);

/** Выполняется на странице: обходит всё, что стол нарисовал на сцене. */
async function readCanvas(tokenId) {
  const { api } = globalThis.__vttgBridge;
  const id = `probe-canvas-${Math.random().toString(36).slice(2)}`;
  const root = await new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error(`Токена ${tokenId} нет на экране`)), 3000);
    api.canvas.registerTokenDecoration({
      id,
      create(context) {
        if (context.tokenId === tokenId) {
          setTimeout(() => {
            let node = context.container;
            if (node.destroyed || !node.parent) return;
            while (node.parent) node = node.parent;
            clearTimeout(timer);
            done(node);
          }, 50);
        }
        return () => {};
      },
      update() {},
    });
  }).finally(() => api.canvas.unregisterTokenDecoration(id));

  const texts = [];
  const shapes = [];
  const visit = (node) => {
    if (!node.visible) return;
    if (typeof node.text === 'string' && node.text) texts.push(node.text);
    const colors = (node.context?.instructions ?? []).map(({ data }) => data?.style?.color);
    if (colors.length > 0) {
      const { x, y, width, height } = node.getLocalBounds();
      shapes.push({ colors: [...new Set(colors)], x, y, width, height });
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(root);
  return { texts, shapes };
}

/**
 * Что нарисовано на сцене: надписи и фигуры с цветами и границами. Нужно для рисунков
 * вне токена: `look` видит только его украшения. `tokenId` — любой видимый участнику токен.
 */
export const canvasOf = (user, tokenId) => user.eval(`await (${readCanvas})(${json(tokenId)})`);

/** Фигуры этого цвета, самое левое место первым. */
export const shapesOf = async (user, tokenId, color) =>
  (await canvasOf(user, tokenId)).shapes
    .filter(({ colors }) => colors.includes(color))
    .sort((a, b) => a.x - b.x);

/** Открывает окно настроек модуля. Своих настроек чужому модулю VTTG не даёт, поэтому через окно. */
export async function openSettings(gm) {
  if ((await count(gm, '.qol-settings')) > 0) return;
  if ((await gm.labels('Гримуар мастера')).length === 0) await gm.press('Настройки');
  await gm.press('Гримуар мастера');
  await gm.wait(`document.querySelector('.qol-settings')`, 5);
}

export async function closeSettings(gm) {
  if ((await count(gm, '.qol-settings')) > 0) await gm.key('Escape');
  await gm.wait(`!document.querySelector('.qol-settings')`, 5);
}

/**
 * Включает или выключает функцию. `onBefore` получает прежнее значение до переключения:
 * уборку записывают в нём, чтобы сбой посередине не оставил настройку изменённой.
 */
export async function setFeature(gm, tab, name, value, onBefore) {
  const field = `document.querySelector('.qol-switch[aria-label=${json(name)}]')`;
  await openSettings(gm);
  await gm.press(tab);
  await delay(300);
  const before = await gm.eval(`${field}?.checked ?? null`);
  if (before === null) throw new Error(`Нет переключателя «${name}»: его подраздел выключен`);
  onBefore?.(before);
  if (before !== value) {
    await gm.eval(`${field}.click()`);
    // Щелчок меняет поле сразу, а при отказе сервера оно возвращается к прежнему.
    await delay(1000);
    if ((await gm.eval(`${field}?.checked`)) !== value)
      throw new Error(`Настройка «${name}» не сохранилась`);
  }
  await closeSettings(gm);
}

/**
 * Выбирает вариант в карточке функции. `onBefore` получает прежний, как в `setFeature`.
 * `label` — подпись поля, `value` — значение варианта, а не его название.
 */
export async function setChoice(gm, tab, name, label, value, onBefore) {
  const field = `[...document.querySelectorAll('.qol-feature__look label')]
    .find((it) => it.textContent.trim().startsWith(${json(label)}))?.querySelector('select')`;
  const open = async () => {
    // После сбоя карточка могла остаться раскрытой, и нажатие её свернуло бы.
    await closeSettings(gm);
    await openSettings(gm);
    await gm.press(tab);
    await gm.press(`Настроить: ${name}`);
    await gm.wait(field, 5);
    return gm.eval(`${field}.value`);
  };
  const before = await open();
  onBefore?.(before);
  if (before !== value) {
    await gm.eval(`(() => {
      const field = ${field};
      field.value = ${json(value)};
      field.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await delay(1000);
    // Открываем заново: так видно сохранённое, а не выбранное.
    await closeSettings(gm);
    if ((await open()) !== value) throw new Error(`Настройка «${label}» не сохранилась`);
  }
  await closeSettings(gm);
}
