import type { Box } from '../shared/places';
import { reportFailure } from '../shared/report';
import type { ModuleApi } from '../shared/vttg';
import { type Creature, listCreatureNames } from '../shared/worldStore';
import { toCenter } from './aim';
import type { SquadChoice } from './choice';
import { joinCombat } from './combat';
import { findNextNumber, toBaseName } from './names';

/** Сколько помнить место отряда, пока его токены не появятся в сцене. */
const RECENT_TIME = 10_000;

interface Recent {
  sceneId: string;
  floorId: string;
  boxes: readonly Box[];
  names: string[];
  until: number;
}

/** Ставит отряд на карту: у каждой копии свой номер, свои хиты и своя инициатива. */
export function createPlacing(api: ModuleApi, onStop: (cleanup: () => void) => void) {
  const stopping = new AbortController();
  onStop(() => stopping.abort());
  /** Отряды ставим по очереди: номера второго зависят от имён первого. */
  let placing: Promise<void> = Promise.resolve();
  /** Своя очередь у боя: он ждёт сервера и не должен задерживать следующий отряд. */
  let joining: Promise<void> = Promise.resolve();
  /** Только что занятые места и имена: в данных сцены они появляются не сразу. */
  let recent: Recent[] = [];
  const listRecent = (sceneId: string) => {
    recent = recent.filter(({ until }) => until > Date.now());
    return recent.filter((it) => it.sceneId === sceneId);
  };

  function rollHitPoints(formula: string | undefined): number | undefined {
    if (!formula) return undefined;
    try {
      const total = api.dice.parseAndRoll(formula)?.total;
      return typeof total === 'number' && Number.isFinite(total)
        ? Math.max(1, Math.round(total))
        : undefined;
    } catch {
      // Формулу в листе пишет человек. Не разобрали — остаются хиты из листа.
      return undefined;
    }
  }

  /** Имена тех, кто уже на сцене или в бою. */
  function listTakenNames(sceneId: string): string[] {
    const scene = api.scene.getCurrentScene();
    const tokens = scene?.id === sceneId ? scene.tokens : [];
    const fighters = api.combat.getEncounter()?.entries.map(({ actorName }) => actorName) ?? [];
    return [
      ...listCreatureNames(tokens.flatMap(({ actorId }) => actorId ?? [])),
      ...fighters,
      ...listRecent(sceneId).flatMap(({ names }) => names),
    ];
  }

  /** Даёт копиям имена с номерами. До боя: он запоминает имя, с которым существо в него попало. */
  function nameCopies(baseName: string, creatureIds: readonly string[], spot: Recent): void {
    if (!baseName) return;
    const first = findNextNumber(baseName, listTakenNames(spot.sceneId));
    let failure: unknown;
    creatureIds.forEach((id, index) => {
      const name = `${baseName} ${first + index}`;
      try {
        api.creatures.update(id, { name });
        spot.names.push(name);
      } catch (error) {
        failure ??= error;
      }
    });
    if (failure) reportFailure(api, 'Не все в отряде получили номера', failure);
  }

  /** `count` — сколько просили: мест на карте могло найтись меньше. */
  async function place(
    creature: Creature,
    spot: Recent,
    { count, isHidden }: Pick<SquadChoice, 'count' | 'isHidden'>,
  ): Promise<string[]> {
    const results = await Promise.allSettled(
      spot.boxes.map((box) =>
        api.tokens.placeCopy(spot.sceneId, {
          creatureId: creature.id,
          ...toCenter(box),
          floorId: spot.floorId,
          hidden: isHidden,
          // Места уже посчитаны по сетке.
          snap: false,
          // Без формулы — полные хиты: образец в списке может быть ранен.
          resourceOverride: rollHitPoints(creature.formula) ?? creature.maxHitPoints,
        }),
      ),
    );
    const placed = results.flatMap((it) => (it.status === 'fulfilled' ? it.value.creatureId : []));
    const failure = results.find((it) => it.status === 'rejected');
    const summary = `Поставлено ${placed.length} из ${count}`;
    if (failure) reportFailure(api, summary, failure.reason);
    else if (placed.length < count) {
      api.notifications.warning('Не всем хватило места', summary);
    }
    nameCopies(toBaseName(creature.name), placed, spot);
    return placed;
  }

  async function join(creatureIds: string[]): Promise<void> {
    if (stopping.signal.aborted || creatureIds.length === 0) return;
    const left = await joinCombat(api, creatureIds, stopping.signal);
    if (left > 0) {
      api.notifications.warning(
        'Не весь отряд в бою',
        `Без инициативы: ${left} из ${creatureIds.length}`,
      );
    }
  }

  return {
    /** Места, которые заняты, но на сцене ещё не появились. */
    listRecentBoxes: (sceneId: string, floorId: string): Box[] =>
      listRecent(sceneId).flatMap((it) => (it.floorId === floorId ? it.boxes : [])),
    /** Занимает места сразу, а ставит по очереди. О неудаче сообщает сам. */
    put(
      creature: Creature,
      { sceneId, floorId, boxes }: Pick<Recent, 'sceneId' | 'floorId' | 'boxes'>,
      { count, isHidden, isFighting }: SquadChoice,
    ): void {
      const spot = { sceneId, floorId, boxes, names: [], until: Date.now() + RECENT_TIME };
      recent.push(spot);
      placing = placing
        .then(async () => {
          if (stopping.signal.aborted) return;
          const placed = await place(creature, spot, { count, isHidden });
          if (!isFighting) return;
          joining = joining
            .then(() => join(placed))
            .catch((error: unknown) =>
              reportFailure(api, 'Отряд на карте, но в бой не попал', error),
            );
        })
        .catch((error: unknown) => reportFailure(api, 'Не удалось поставить отряд', error));
    },
  };
}

export type Placing = ReturnType<typeof createPlacing>;
