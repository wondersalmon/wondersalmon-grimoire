// Уборка живых сценариев на подставном мире: чужое она трогать не должна.
import { describe, expect, it } from 'vitest';

import { withTable } from './world/stage.mjs';

function createTable({ combat = null, refuse = () => false } = {}) {
  const world = { combat, lastEvent: 0, events: [], actors: [] };
  const calls = [];
  const checks = [];
  const say = (id, authorId, type = 'text') => {
    world.lastEvent += 1;
    world.events.push({
      id: world.lastEvent,
      name: 'chat:message',
      args: [{ id, authorId, type }],
    });
  };
  const actions = {
    'creatures.create': ({ name }) => (world.actors.push({ id: 'rat', name }), { id: 'rat' }),
    'actors.create': ({ name }) => (world.actors.push({ id: 'hero', name }), { id: 'hero' }),
    'creatures.remove': (id) => void (world.actors = world.actors.filter((it) => it.id !== id)),
    'actors.remove': (id) => void (world.actors = world.actors.filter((it) => it.id !== id)),
    'combat.start': () => void (world.combat = { id: 'own', isActive: true }),
    'combat.end': () => void (world.combat = null),
    'scene.getAllActors': () => world.actors,
  };
  const user = (id) => ({
    state: async () => ({
      user: { id },
      combat: world.combat,
      scene: { id: 'home' },
      lastEvent: world.lastEvent,
    }),
    call: async (name, ...args) => {
      calls.push([name, ...args]);
      return actions[name]?.(...args);
    },
    say: async (text) => say(text, id),
    wait: async () => true,
    events: async ({ after }) => world.events.filter((it) => it.id > after),
  });
  const table = {
    gm: user('gm'),
    player: user('player'),
    check: (what, isOk) => checks.push([what, isOk]),
    eventually: async () => {},
    async fixture({ scene, tokens }) {
      calls.push(['fixture', scene, tokens.length]);
      if (world.combat?.isActive || refuse(scene)) throw new Error('Стол не готов');
      return { sceneId: scene, tokens: { '[тест] Герой': {}, rat: {}, 'rat #2': {} } };
    },
  };
  const called = (name) => calls.filter((it) => it[0] === name);
  return { table, world, calls, checks, called, say };
}

describe('уборка живых сценариев', () => {
  const foreign = { id: 'foreign', isActive: true };

  it('при идущем бое не начинает и ничего не меняет', async () => {
    const { table, world, calls } = createTable({ combat: foreign });
    await expect(withTable(table, async () => {})).rejects.toThrow('уже идёт бой');
    expect(calls).toEqual([]);
    expect(world.combat).toBe(foreign);
  });

  it('бой начали, пока готовился стол: оставляет его и чужие сообщения', async () => {
    const { table, world, called, say } = createTable({
      refuse: () => {
        world.combat = foreign;
        say('рука', 'gm');
        return true;
      },
    });
    await expect(withTable(table, async () => {})).rejects.toThrow('Стол не готов');
    expect(world.combat).toBe(foreign);
    expect([called('combat.end'), called('chat.deleteMessage'), world.actors]).toEqual([
      [],
      [],
      [],
    ]);
  });

  it('после сбоя сценария убирает его бой, сообщения и участников', async () => {
    const { table, world, called, say } = createTable();
    say('раньше', 'gm');
    const play = async ({ gm, player }) => {
      await gm.call('combat.start');
      await player.say('своё');
      say('руками', 'player');
      say('гость', 'other');
      say('инициатива', 'gm', 'roll');
      throw new Error('Сбой');
    };
    await expect(withTable(table, play)).rejects.toThrow('Сбой');
    expect(world.combat).toBeNull();
    expect(called('chat.deleteMessage')).toEqual([
      ['chat.deleteMessage', 'своё'],
      ['chat.deleteMessage', 'инициатива'],
    ]);
    expect(world.actors).toEqual([]);
  });

  it('бой, который начал не сценарий, не завершает', async () => {
    const { table, world, called } = createTable();
    await withTable(table, async () => {
      world.combat = foreign;
    }).catch(() => {});
    expect(world.combat).toBe(foreign);
    expect(called('combat.end')).toEqual([]);
  });

  it('после удачного прогона стол убран', async () => {
    const { table, checks, called } = createTable();
    await withTable(table, async () => {});
    expect(checks).toEqual([['стол убран', true]]);
    expect(called('fixture').at(-1)).toEqual(['fixture', 'Сценарии', 0]);
    expect(called('scene.openScene').at(-1)).toEqual(['scene.openScene', 'home']);
  });
});
