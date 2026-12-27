// Рисунки на карте: путь за ход и призраки врагов. Как запускать — в README.md этой папки.
import { setTimeout as delay } from 'node:timers/promises';
import { canvasOf, placeOf, setFeature, shapesOf, withTable } from './stage.mjs';

export const timeout = 200;

/** Функция по умолчанию выключена, сценарий включает её сам. */
const GHOSTS = 'Призраки врагов';
/** Цвет призрака из src/ghosts/drawing.ts. */
const GHOST = 0xdfe6ff;
/** Стена поперёк сцены: герой слева, прячемся справа. */
const WALL_X = 600;
const AT_HOME = { x: 425, y: 225 };
const BEHIND = { x: 725, y: 225 };

const DISTANCE = /^\d[\d,]*( \/ [\d,]+)? \S+$/;

export default (table) =>
  withTable(
    table,
    async ({ gm, player, check, eventually, onTidy, sceneId, hero, rat, second }) => {
      const both = [
        ['мастер', gm],
        ['игрок', player],
      ];
      const move = ({ tokenId }, place) => gm.call('tokens.move', sceneId, tokenId, place);
      /** Подпись пути. Смотрим через героя: его видят оба. */
      const label = async (user) =>
        (await canvasOf(user, hero.tokenId)).texts.filter((it) => DISTANCE.test(it));

      // Путь за ход
      await gm.call('combat.start');
      await gm.wait('api.combat.getEncounter()?.isActive');
      await gm.call('combat.add', [hero.actorId, rat.actorId]);
      await gm.wait('api.combat.getEncounter().entries.length === 2');
      // Инициатива, заданная сразу после добавления, иногда теряется.
      await delay(700);
      const totals = async () =>
        Object.fromEntries(
          (await gm.state()).combat.entries.map(({ actorId, total }) => [actorId, total]),
        );
      for (const [{ actorId }, total] of [
        [hero, 15],
        [rat, 5],
      ]) {
        await gm.call('combat.setInitiative', actorId, total);
        await eventually(`инициатива ${total}`, totals, (it) => it[actorId] === total);
      }
      await gm.call('combat.nextTurn');
      await delay(700);
      const before = Object.fromEntries(
        await Promise.all(both.map(async ([who, user]) => [who, (await label(user)).length])),
      );
      await move(hero, { x: 325, y: 225 });
      for (const [who, user] of both) {
        await eventually(
          `путь героя подписан, ${who}`,
          () => label(user),
          (it) => it.length === before[who] + 1,
        );
      }
      const own = await label(gm);
      await move(second, { x: 525, y: 425 });
      await delay(1000);
      check('чужой токен путь не меняет', String(await label(gm)) === String(own), await label(gm));

      await gm.call('combat.nextTurn');
      await eventually(
        'новый ход стирает прежний путь',
        () => label(gm),
        (it) => it.length === before.мастер,
      );
      await move(rat, { x: 475, y: 225 });
      await eventually(
        'мастер видит путь крысы',
        () => label(gm),
        (it) => it.length === before.мастер + 1,
      );
      await eventually(
        'крыса сдвинулась и у игрока',
        () => placeOf(player, rat.tokenId),
        (it) => it === '450,200',
      );
      await delay(500);
      const seen = await label(player);
      check('игроку путь чудовища не показан', seen.length === before.игрок, seen);
      await move(rat, AT_HOME);
      await eventually(
        'возврат на место складывает путь',
        () => label(gm),
        (it) => it.length === before.мастер,
      );

      // Призраки врагов. Бой идёт: его конец должен стереть призрака.
      await setFeature(gm, 'Боевая магия', GHOSTS, true, (wasOn) =>
        onTidy('призраки', ({ gm: master }) => setFeature(master, 'Боевая магия', GHOSTS, wasOn)),
      );
      const vision = await gm.eval(`(() => {
        const { playerVisionEnabled = false, fogOfWarEnabled = false } =
          globalThis.__vttgBridge.api.scene.getCurrentScene().visionSettings ?? {};
        return { playerVisionEnabled, fogOfWarEnabled };
      })()`);
      onTidy('зрение', ({ gm: master }) =>
        master.call('scene.updateScene', sceneId, { visionSettings: vision }),
      );
      onTidy('стена', ({ gm: master }) =>
        master.call('scene.clearWalls', sceneId, { allFloors: true }),
      );
      await gm.call('scene.clearWalls', sceneId, { allFloors: true });
      await gm.call('scene.updateScene', sceneId, {
        visionSettings: { playerVisionEnabled: true, fogOfWarEnabled: false },
      });
      await gm.call('scene.addWalls', sceneId, [
        {
          type: 'wall',
          points: [WALL_X, 0, WALL_X, 800],
          color: '#FF0000',
          width: 4,
          adminOnly: true,
          blocksMovement: false,
          blocksVision: true,
          blocksLight: true,
        },
      ]);
      await gm.wait(
        `api.scene.getCurrentScene().drawings.some((it) => it.blocksVision && it.points[0] === ${WALL_X})`,
      );
      const ghosts = (user) => shapesOf(user, hero.tokenId, GHOST);
      const isGone = (it) => it.length === 0;
      /** Прячет токен за стену и ждёт призрака. До этого враг должен постоять на виду. */
      const hide = async (title, token) => {
        await delay(1500);
        await move(token, { ...BEHIND, y: token === rat ? BEHIND.y : 425 });
        await eventually(
          title,
          () => ghosts(player),
          (it) => it.length > 0,
        );
      };

      await eventually('крыса на виду, призрака нет', () => ghosts(player), isGone);
      await hide('ушла за стену — остался призрак', rat);
      const [ghost] = await ghosts(player);
      check(
        'призрак стоит до стены, а не там, где враг',
        ghost && ghost.x > AT_HOME.x - 25 && ghost.x + ghost.width / 2 < WALL_X,
        ghost,
      );
      check(
        'настоящего места игрок не знает',
        (await placeOf(player, rat.tokenId)) === ',',
        await placeOf(player, rat.tokenId),
      );
      check('мастер призраков не видит', isGone(await ghosts(gm)));

      await move(rat, AT_HOME);
      await eventually('вышла на вид — призрак пропал', () => ghosts(player), isGone);
      await hide('ушла снова — призрак вернулся', rat);
      await gm.call('combat.end');
      await gm.wait('!api.combat.getEncounter()?.isActive');
      await eventually('конец боя стирает призраков', () => ghosts(player), isGone);

      await hide('вне боя призрак тоже остаётся', second);
      await gm.call('tokens.remove', sceneId, second.tokenId);
      await eventually('мастер удалил токен — призрак пропал', () => ghosts(player), isGone);
    },
  );
