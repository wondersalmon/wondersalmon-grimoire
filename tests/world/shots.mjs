// Снимки для README и документации. Как запускать — в README.md этой папки.
import { setTimeout as delay } from 'node:timers/promises';
import { addMap } from './art.mjs';
import { count, listCopies, pickFromList, setPaused } from './stage.mjs';

export const timeout = 280;

const FOLDER = 'vttg-report/shots';
const MAP = { width: 1600, height: 900 };
const ABILITIES = ['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma'];
const body = (current, max, more = {}) => ({
  size: 'medium',
  type: 'humanoid',
  abilities: Object.fromEntries(ABILITIES.map((name) => [name, 10])),
  hitPoints: { current, max, temp: 0 },
  ...more,
});

const FRAME = { frameUrl: 'assets/token-frames/0.png', disposition: 'hostile' };
const SIZE = [1440, 810];

export default async function shoot({ gm, player, users, fixture, eventually }) {
  const before = await gm.state();
  if (before.combat?.isActive) throw new Error('В мире уже идёт бой. Закончите его сами');
  const { user } = await player.state();
  const listMessages = () =>
    gm.eval(
      `globalThis.__vttgBridge.api.chat.getMessages().map(({ id, authorId }) => ({ id, authorId }))`,
    );
  const old = new Set((await listMessages()).map(({ id }) => id));
  const oldCopies = new Set((await listCopies(gm, 'Гоблин')).map(({ id }) => id));
  const made = [];
  const add = async (kind, data) => {
    const { id } = await gm.call(`${kind}.create`, data);
    made.push([kind, id]);
    return id;
  };
  const map = await addMap(gm, MAP);

  try {
    const hero = (name, hitPoints) =>
      add('actors', {
        name,
        token: { showName: false },
        ownerIds: [user.id],
        system: body(hitPoints, hitPoints, {
          type: undefined,
          movement: { walk: 30, units: 'ft' },
        }),
      });
    const lyra = await hero('Лира', 24);
    const thorn = await hero('Торн', 38);
    const miren = await hero('Мирен', 20);
    const foe = (name, hitPoints, system = {}, scale = 1) =>
      add('creatures', {
        name,
        token: { ...FRAME, scale },
        system: body(hitPoints, hitPoints, system),
      });
    const goblin = await foe('Гоблин', 7, {
      hitPoints: { current: 7, max: 7, temp: 0, formula: '2к6' },
    });
    const giant = { size: 'large', type: 'giant', languages: ['Гигантский'] };
    const troll = await foe('Мостовой тролль', 84, giant, 2);
    const { sceneId, tokens } = await fixture({
      scene: 'Снимки',
      ...MAP,
      tokens: [
        { actor: lyra, x: 575, y: 375 },
        { actor: thorn, x: 725, y: 475 },
        { actor: miren, x: 475, y: 525 },
        { creatureId: troll, x: 1000, y: 450 },
        { creatureId: goblin, x: 875, y: 325 },
        { creatureId: goblin, x: 875, y: 625 },
      ],
    });
    await gm.call('scene.updateScene', sceneId, { backgroundImage: map });
    await player.call('scene.openScene', sceneId);
    await delay(3000);
    const shot = (user, name) => user.shot(`${FOLDER}/${name}.png`, ...SIZE);
    const seen = (what, user, selector) =>
      eventually(
        what,
        () => count(user, selector),
        (it) => it > 0,
      );
    await setPaused(gm, false);
    await gm.press('Убрать пятна крови со сцены');
    for (const user of [gm, player]) await user.size(...SIZE);

    // Бой: ход Торна, путь к троллю, удар по троллю.
    const boss = tokens[troll];
    await gm.menu(boss.tokenId, 'Показать босс-бар');
    await seen('босс-бар', player, '.qol-boss');
    await seen('босс-бар у мастера', gm, '.qol-boss__name');
    await gm.eval(`document.querySelector('.qol-boss__name').click()`);
    await delay(300);
    await gm.key('Enter');
    const knight = tokens['Торн'];
    const order = [
      [knight, 19],
      [boss, 14],
      [tokens['Лира'], 11],
      [tokens['Мирен'], 8],
    ];
    await gm.call('combat.start');
    await gm.wait('!!api.combat.getEncounter()?.isActive');
    await gm.call(
      'combat.add',
      order.map(([{ actorId }]) => actorId),
    );
    await gm.wait(`api.combat.getEncounter().entries.length === ${order.length}`);
    for (const [{ actorId }, total] of order) await gm.call('combat.setInitiative', actorId, total);
    await delay(800);
    await gm.call('combat.nextTurn');
    await delay(800);
    for (const [x, y] of [
      [825, 475],
      [925, 475],
    ]) {
      await gm.call('tokens.move', sceneId, knight.tokenId, { x, y });
      await delay(900);
    }
    for (const left of [45, 36]) {
      await gm.call('creatures.update', boss.actorId, {
        system: body(left, 84, giant),
      });
      await delay(900);
    }
    await delay(1500);
    await gm.eval('document.activeElement?.blur()');
    await shot(player, 'combat-player');
    await shot(gm, 'combat-gm');
    await gm.press('Убрать босс-бар');
    await gm.call('combat.end');

    // Титр
    await gm.say('/титр Мост через Чёрную');
    await seen('титр', player, '.qol-title');
    await delay(1200);
    await shot(player, 'title');
    await delay(7500);

    // Голосование
    await gm.say('/выбор Тролль требует плату. Что делаем? @ *Платим *Дерёмся *Ищем брод');
    await seen('голосование', player, '.qol-poll');
    await player.press('Ищем брод');
    await delay(1000);
    await shot(player, 'poll');
    await gm.press('Закончить');
    await delay(800);
    for (const user of [gm, player]) await user.press('Скрыть голосование');

    // Перерыв
    await gm.press('Объявить перерыв');
    await seen('перерыв', player, '.qol-break');
    await player.press('Отхожу');
    // Остальные игроки, если их впустили: двое на месте, один молчит.
    for (const name of ['second', 'third']) {
      if (!users[name]) continue;
      await seen(`перерыв, ${name}`, users[name], '.qol-break');
      await users[name].press('Я здесь');
    }
    await delay(5500);
    if (users.fourth) await shot(users.fourth, 'pause');
    await shot(gm, 'break');
    await gm.ui('press', '--id', 'grimoire-break-end');
    await delay(1500);

    // Языки. Прежние сообщения должны погаснуть.
    await delay(9000);
    await gm.select(boss.tokenId);
    await gm.press('На каком языке говорить');
    await gm.press('Великаний');
    await delay(500);
    await gm.say('Десять золотых, или искупаетесь!');
    await delay(1500);
    await shot(gm, 'tongue-gm');
    await shot(player, 'tongue-player');
    await gm.press('Вернуться к обычной речи');
    // Панель выделенного токена закрыла бы плашку отряда.
    await gm.eval('document.activeElement?.blur()');
    await gm.key('Escape');
    await delay(500);

    // Отряд
    const isListed = `[...document.querySelectorAll('h3')].some((it) => it.textContent.trim() === 'Гоблин' && it.offsetParent)`;
    if (!(await gm.eval(isListed))) await gm.press('Существа');
    await delay(1000);
    await pickFromList(gm, 'Гоблин', 'Поставить отряд');
    await seen('плашка отряда', gm, '.qol-squad');
    await gm.eval('document.activeElement?.blur()');
    for (let i = 0; i < 3; i += 1) await gm.key('ArrowLeft');
    await delay(700);
    await shot(gm, 'squad-aim');
    await gm.key('Enter');
    await delay(3500);
    await shot(gm, 'squad-placed');
    await gm.press('Существа');
  } finally {
    if ((await gm.state()).combat?.isActive) await gm.call('combat.end');
    await fixture({ scene: 'Снимки', ...MAP, tokens: [] }).catch(() => {});
    await gm.press('Убрать пятна крови со сцены').catch(() => {});
    await setPaused(gm, before.paused).catch(() => {});
    // Чат: только написанное за время съёмки этими двумя учётными записями.
    for (const { id, authorId } of await listMessages())
      if (!old.has(id) && [before.user.id, user.id].includes(authorId))
        await gm.call('chat.deleteMessage', id).catch(() => {});
    const copies = await listCopies(gm, 'Гоблин').catch(() => []);
    made.push(...copies.filter(({ id }) => !oldCopies.has(id)).map(({ id }) => ['creatures', id]));
    for (const [kind, id] of made) await gm.call(`${kind}.remove`, id).catch(() => {});
  }
}
