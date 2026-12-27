import type { Feature } from '../shared/featureRunner';
import { isRecord } from '../shared/guards';
import { createMasterRecords } from '../shared/masterRecords';
import { attempt, reportFailure } from '../shared/report';
import { listen, withCleanups } from '../shared/scope';
import type { Point, SceneToken, TokenMenuContext, TokenTarget } from '../shared/vttg';
import { trackSelection } from '../shared/selection';
import { forgetLanding, getLanding, isTeleported, markTeleport } from '../shared/teleports';
import { createTokenMover } from '../shared/tokenMover';

const DATA_KEY = 'attached';

const clamp = (value: number, max: number): number => Math.max(0, Math.min(value, max));

/** К какому токену прикреплён и где стоит относительно него. */
interface Link {
  carrierId: string;
  dx: number;
  dy: number;
}

function readLink(value: unknown): Link | null {
  if (!isRecord(value)) return null;
  const { carrierId, dx, dy } = value;
  if (typeof carrierId !== 'string' || !Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  return { carrierId, dx: dx as number, dy: dy as number };
}

/**
 * Прикреплённые токены едут следом: всадник за конём, груз за повозкой. Переносит
 * их клиент мастера, поэтому у него должна быть открыта та же сцена.
 */
export const attach: Feature = {
  key: 'attach',
  start: (api) =>
    withCleanups((onStop) => {
      if (!api.scene.isGM()) return;

      const selection = trackSelection(api);
      onStop(selection.stop);
      const mover = createTokenMover(api, 'attach-size');
      onStop(mover.stop);

      const toTarget = (sceneId: string, id: string): TokenTarget => ({
        kind: 'token',
        id,
        sceneId,
      });
      /**
       * К кому прикрепил мастер. На самом токене лежит то же и место возле носителя, но
       * данные токена меняет и его владелец: переносить по ним одним нельзя.
       */
      const approved = createMasterRecords(api, onStop, {
        prefix: 'attached:',
        title: 'Не удалось прочитать прикрепления',
      });
      void approved.load();
      const toKey = (sceneId: string, tokenId: string) => `${sceneId}/${tokenId}`;
      const readSaved = (sceneId: string, tokenId: string) =>
        readLink(api.moduleData.get(toTarget(sceneId, tokenId), DATA_KEY));
      function getLink(sceneId: string, tokenId: string): Link | null {
        const carrierId = approved.get(toKey(sceneId, tokenId));
        if (carrierId === undefined) return null;
        const link = readSaved(sceneId, tokenId);
        return link?.carrierId === carrierId ? link : null;
      }
      const getTokens = (sceneId: string): readonly SceneToken[] => {
        const scene = api.scene.getCurrentScene();
        return scene?.id === sceneId ? scene.tokens : [];
      };

      /** Едет ли `tokenId` за `carrierId`, сам или через другие токены. */
      function follows(sceneId: string, tokenId: string, carrierId: string): boolean {
        const seen = new Set<string>();
        let current: string | undefined = tokenId;
        while (current && !seen.has(current)) {
          seen.add(current);
          current = getLink(sceneId, current)?.carrierId;
          if (current === carrierId) return true;
        }
        return false;
      }

      /** Кого из выделенных можно прикрепить к нажатому токену. */
      const listRiders = ({ sceneId, tokenId }: TokenMenuContext): SceneToken[] =>
        selection.getTokens().filter(({ id }) => id !== tokenId && !follows(sceneId, tokenId, id));

      async function saveLink(
        sceneId: string,
        rider: SceneToken,
        carrier: SceneToken,
      ): Promise<void> {
        const dx = rider.x - carrier.x;
        const dy = rider.y - carrier.y;
        const link = getLink(sceneId, rider.id);
        if (link?.carrierId === carrier.id && link.dx === dx && link.dy === dy) return;
        if (link?.carrierId !== carrier.id) {
          await approved.set(toKey(sceneId, rider.id), carrier.id);
        }
        const next: Link = { carrierId: carrier.id, dx, dy };
        await api.moduleData.set(toTarget(sceneId, rider.id), DATA_KEY, next);
      }

      /** Место прикреплённого токена, не дальше края карты. */
      function placeOf(rider: SceneToken, carrier: Point, { dx, dy }: Link): Point {
        const { width = Infinity, height = Infinity } = api.scene.getCurrentScene() ?? {};
        const size = mover.getSize(rider.id);
        return {
          x: clamp(carrier.x + dx, width - size),
          y: clamp(carrier.y + dy, height - size),
        };
      }

      /** Токен собрали с другими: теперь его место возле носителя здесь. */
      function relink(sceneId: string, rider: SceneToken, carrier: SceneToken): void {
        const land = (token: SceneToken): SceneToken => {
          const { x, y } = getLanding(token.id) ?? token;
          return { ...token, x, y };
        };
        saveLink(sceneId, land(rider), land(carrier)).catch((error: unknown) =>
          reportFailure(api, 'Не удалось прикрепить токены', error),
        );
      }

      /** Запоминает новое место прикреплённого токена, если его выбрал мастер, а носитель стоял. */
      function settle(sceneId: string, rider: SceneToken, tokens: readonly SceneToken[]): void {
        if (!getLanding(rider.id)?.isPlaced) return;
        const link = getLink(sceneId, rider.id);
        const carrier = tokens.find(({ id }) => id === link?.carrierId);
        if (carrier) relink(sceneId, rider, carrier);
      }

      /** Ставит прикреплённых на их места возле токена, который сдвинулся. */
      function pull(sceneId: string, carrier: SceneToken, tokens: readonly SceneToken[]): void {
        const { id: carrierId, floorId = 'base' } = carrier;
        const landing = isTeleported(carrier) ? getLanding(carrierId) : null;
        for (const rider of tokens) {
          const link = getLink(sceneId, rider.id);
          if (link?.carrierId !== carrierId) continue;
          // Два мастера могли разом прикрепить токены друг к другу: по кругу не возим.
          if (follows(sceneId, carrierId, rider.id)) continue;

          // Перенесли вместе с носителем. Сама она может быть ещё в пути: VTTG сообщает
          // о токенах по одному.
          const riderLanding = getLanding(rider.id);
          if (riderLanding?.isPlaced && riderLanding.operation === landing?.operation) {
            relink(sceneId, rider, carrier);
            continue;
          }

          const place = placeOf(rider, carrier, link);
          const isOnFloor = (rider.floorId ?? 'base') === floorId;
          // Уже на месте: её перетащили вместе или это сделал другой мастер.
          if (isOnFloor && rider.x === place.x && rider.y === place.y) continue;
          if (landing) markTeleport(rider.id, place, landing.operation, false);
          try {
            mover.move(sceneId, rider, place, {
              animate: isOnFloor,
              ...(isOnFloor ? {} : { floorId }),
            });
          } catch (error) {
            console.error(`[${api.moduleId}] Прикреплённый токен не сдвинулся`, error);
          }
        }
      }

      const pending = new Set<string>();
      onStop(() => pending.clear());
      // Оба хука могут прийти при одном переносе. Объединяем их в той же микрозадаче,
      // в которой и раньше читали обновлённую сцену.
      const pullLater = (sceneId: string, tokenId: string) => {
        const key = JSON.stringify([sceneId, tokenId]);
        if (pending.has(key)) return;
        pending.add(key);
        queueMicrotask(() => {
          if (!pending.delete(key)) return;
          const tokens = getTokens(sceneId);
          const token = tokens.find(({ id }) => id === tokenId);
          if (!token) return;
          if (!isTeleported(token)) forgetLanding(tokenId);
          settle(sceneId, token, tokens);
          pull(sceneId, token, tokens);
        });
      };
      listen(api, onStop, 'token:moved', pullLater);
      listen(api, onStop, 'token:floor-changed', pullLater);

      api.contextMenu.register({
        id: 'attach',
        target: 'token',
        group: 'Мастер',
        label: 'Прикрепить сюда выделенных',
        icon: 'tabler:link',
        gmOnly: true,
        isVisible: (context) => listRiders(context).length > 0,
        async onSelect(context) {
          const { sceneId, tokenId } = context;
          const carrier = getTokens(sceneId).find(({ id }) => id === tokenId);
          if (!carrier) return;
          const riders = listRiders(context);
          const results = await Promise.allSettled(
            riders.map((rider) => saveLink(sceneId, rider, carrier)),
          );
          const failures = results.filter((it) => it.status === 'rejected');
          if (failures.length > 0) {
            const title = `Не удалось прикрепить: ${failures.length} из ${riders.length}`;
            reportFailure(api, title, failures[0]!.reason);
          }
        },
      });
      onStop(() => api.contextMenu.unregister('attach'));

      api.contextMenu.register({
        id: 'detach',
        target: 'token',
        group: 'Мастер',
        label: 'Открепить',
        icon: 'tabler:unlink',
        gmOnly: true,
        isVisible: ({ sceneId, tokenId }) => readSaved(sceneId, tokenId) !== null,
        async onSelect({ sceneId, tokenId }) {
          await attempt(api, 'Не удалось открепить токен', async () => {
            await approved.delete(toKey(sceneId, tokenId));
            await api.moduleData.delete(toTarget(sceneId, tokenId), DATA_KEY);
          });
        },
      });
      onStop(() => api.contextMenu.unregister('detach'));
    }),
};
