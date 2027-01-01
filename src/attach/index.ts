import type { Feature } from '../shared/featureRunner';
import { createMasterRecords } from '../shared/masterRecords';
import { attempt, reportFailure } from '../shared/report';
import { listen, withCleanups } from '../shared/scope';
import type { Point, SceneToken, TokenDecorationContext, TokenMenuContext } from '../shared/vttg';
import { trackSelection } from '../shared/selection';
import { forgetLanding, getLanding, isTeleported, markTeleport } from '../shared/teleports';
import { trackTokenSizes } from '../shared/tokenSizes';
import {
  DATA_KEY,
  newRevision,
  readApproval,
  readSavedLink,
  retirementKey,
  tokenTarget,
  type Link,
  type LinkIdentity,
} from './link';
import { confirmCarry, reportRefusals } from './outcome';
import { addSeatItem } from './seat';

/** Идущая правка одного токена. */
interface Operation {
  /** С какого носителя она сейчас ссаживает: посадка на него — прежняя, а не новая. */
  leaving?: string;
  /** С какого уже ссадила или ссаживает: сцена может ещё показывать токен на нём. */
  left?: string;
}

const clamp = (value: number, max: number): number => Math.max(0, Math.min(value, max));

/**
 * Прикреплённые токены едут следом. Того, кто стоит на носителе, возит сам VTTG: всадник
 * на коне, груз на повозке. Кто стоит рядом, держит своё место в строю: VTTG так не
 * умеет, поэтому их переносит клиент мастера, и у него должна быть открыта та же сцена.
 */
export const attach: Feature = {
  key: 'attach',
  start: (api) =>
    withCleanups((onStop) => {
      if (!api.scene.isGM()) {
        addSeatItem(api, onStop);
        return;
      }

      const selection = trackSelection(api);
      onStop(selection.stop);
      const changes = new Map<string, Promise<void>>();
      const toKey = (sceneId: string, tokenId: string) => `${sceneId}/${tokenId}`;
      /** Связи, которые посадка отменила, а хранилище об этом ещё не знает. */
      const unsaved = new Map<string, string>();
      /** Чья правка токена идёт сейчас и какая правка записала последнюю связь. */
      const running = new Map<string, Operation>();
      const written = new Map<string, { id: string; by: Operation }>();
      let isLoaded = false;
      const revokedKey = (key: string, link: LinkIdentity) =>
        `revoked/${key}/${retirementKey(link)}`;
      /**
       * К кому прикрепил мастер. На самом токене лежит то же и место возле носителя, но
       * данные токена меняет и его владелец: переносить по ним одним нельзя.
       */
      function reconcile() {
        const scene = api.scene.getCurrentScene();
        // До первого удачного чтения посадку было не с чем сверить.
        const isFirst = !isLoaded;
        isLoaded = true;
        scene?.tokens.forEach(({ id, carriedBy }) => {
          const key = toKey(scene.id, id);
          const link = activeApproval(key);
          // Связь, записанную отсюда, сверила сама посадка: данные сцены могли отстать.
          const isOurs = !!link && written.get(key)?.id === retirementKey(link);
          const mount = carriedBy?.tokenId;
          const isOld = isOurs || running.get(key)?.left === mount;
          dropStale(scene.id, id, isFirst && !isOld ? mount : undefined);
        });
      }

      const approved = createMasterRecords(api, onStop, {
        prefix: 'attached:',
        title: 'Не удалось прочитать прикрепления',
        onChange: reconcile,
      });

      function change(
        sceneId: string,
        tokenId: string,
        action: (operation: Operation) => Promise<void>,
      ): Promise<void> {
        const key = toKey(sceneId, tokenId);
        const previous = changes.get(key) ?? Promise.resolve();
        const run = async () => {
          const operation: Operation = {};
          running.set(key, operation);
          try {
            await action(operation);
          } finally {
            running.delete(key);
          }
        };
        const next = previous.then(run, run);
        changes.set(key, next);
        const forget = () => {
          if (changes.get(key) === next) changes.delete(key);
        };
        void next.then(forget, forget);
        return next;
      }

      function activeApproval(key: string): LinkIdentity | null {
        const link = readApproval(approved.get(key));
        return link && approved.get(revokedKey(key, link)) !== true ? link : null;
      }

      function getLink(sceneId: string, tokenId: string): Link | null {
        const key = toKey(sceneId, tokenId);
        const permission = activeApproval(key);
        if (!permission || unsaved.get(key) === retirementKey(permission)) return null;
        const target = tokenTarget(sceneId, tokenId);
        const link = readSavedLink(api, target);
        if (link?.carrierId !== permission.carrierId || link.revision !== permission.revision)
          return null;
        return api.moduleData.get(target, retirementKey(link)) === true ? null : link;
      }
      const getTokens = (sceneId: string): readonly SceneToken[] => {
        const scene = api.scene.getCurrentScene();
        return scene?.id === sceneId ? scene.tokens : [];
      };

      /** Везёт ли токен сам VTTG. */
      const isRiding = (sceneId: string, tokenId: string): boolean =>
        !!getTokens(sceneId).find(({ id }) => id === tokenId)?.carriedBy;

      const mounts = new WeakMap<TokenDecorationContext, string>();
      function observe(context: TokenDecorationContext): void {
        const carrier = context.getToken()?.carriedBy?.tokenId;
        const isNewMount = !!carrier && carrier !== mounts.get(context);
        if (carrier) mounts.set(context, carrier);
        else mounts.delete(context);
        dropStale(context.sceneId, context.tokenId, isNewMount ? carrier : undefined);
      }

      const sizes = trackTokenSizes(api, 'attach-size', { onCreate: observe, onUpdate: observe });
      onStop(sizes.stop);
      void approved.load();

      /** Едет ли `tokenId` за `carrierId`, сам или через другие токены. */
      function follows(
        sceneId: string,
        tokens: readonly SceneToken[],
        tokenId: string,
        carrierId: string,
      ): boolean {
        const seen = new Set<string>();
        let current: string | undefined = tokenId;
        while (current && !seen.has(current)) {
          const id: string = current;
          seen.add(id);
          const ride = tokens.find((it) => it.id === id)?.carriedBy;
          current = ride?.tokenId ?? getLink(sceneId, id)?.carrierId;
          if (current === carrierId) return true;
        }
        return false;
      }

      /** Кого из выделенных можно прикрепить к нажатому токену. */
      function listRiders({ sceneId, tokenId }: TokenMenuContext): SceneToken[] {
        const tokens = getTokens(sceneId);
        return selection
          .getTokens()
          .filter(({ id }) => id !== tokenId && !follows(sceneId, tokens, tokenId, id));
      }

      /**
       * Стоит ли токен на носителе, а не рядом. Считаем по кругу, как VTTG: угловых на
       * большом корабле он принял бы за подошедших со стороны и поставил в центр.
       */
      function isOn(rider: SceneToken, carrier: SceneToken): boolean {
        if ((rider.floorId ?? 'base') !== (carrier.floorId ?? 'base')) return false;
        const from = sizes.toCenter(rider, rider);
        const to = sizes.toCenter(carrier, carrier);
        return Math.hypot(from.x - to.x, from.y - to.y) < sizes.getSize(carrier.id) / 2;
      }

      /** Отмены прежних связей новой не касаются. Без уборки они копились бы в мире и на токене. */
      async function forgetRetired(
        sceneId: string,
        tokenId: string,
        replaced: LinkIdentity | null,
      ): Promise<void> {
        const key = toKey(sceneId, tokenId);
        const target = tokenTarget(sceneId, tokenId);
        const prefix = `revoked/${key}/`;
        const ids = new Set(
          approved.keys().flatMap((it) => (it.startsWith(prefix) ? it.slice(prefix.length) : [])),
        );
        if (replaced) ids.add(retirementKey(replaced));
        // Другой мастер мог уже записать свою связь: её отмена ещё нужна.
        const current = readApproval(approved.get(key));
        if (current) ids.delete(retirementKey(current));
        try {
          for (const id of ids) {
            if (approved.get(prefix + id) !== undefined) await approved.delete(prefix + id);
            if (api.moduleData.get(target, id) != null) await api.moduleData.delete(target, id);
          }
        } catch (error) {
          console.error(`[${api.moduleId}] Старые отмены прикрепления не убраны`, error);
        }
      }

      async function saveLink(
        operation: Operation,
        sceneId: string,
        rider: SceneToken,
        carrier: SceneToken,
      ): Promise<void> {
        const dx = rider.x - carrier.x;
        const dy = rider.y - carrier.y;
        const link = getLink(sceneId, rider.id);
        if (link?.carrierId === carrier.id && link.dx === dx && link.dy === dy) return;
        const target = tokenTarget(sceneId, rider.id);
        if (link?.carrierId === carrier.id) {
          await api.moduleData.set(target, DATA_KEY, { ...link, dx, dy });
          return;
        }
        const key = toKey(sceneId, rider.id);
        const replaced = readApproval(approved.get(key));
        const previous = readSavedLink(api, target);
        const next = { carrierId: carrier.id, revision: newRevision() };
        await api.moduleData.set(target, DATA_KEY, { ...next, dx, dy });
        try {
          await approved.set(key, next);
          written.set(key, { id: retirementKey(next), by: operation });
        } catch (error) {
          // Если другой мастер уже записал свою связь, не заменяем её при откате.
          if (readSavedLink(api, target)?.revision === next.revision) {
            try {
              if (previous) await api.moduleData.set(target, DATA_KEY, previous);
              else await api.moduleData.delete(target, DATA_KEY);
            } catch (rollbackError) {
              console.error(`[${api.moduleId}] Прежняя связь не восстановилась`, rollbackError);
            }
          }
          throw error;
        }
        await forgetRetired(sceneId, rider.id, replaced);
      }

      async function revoke(key: string, link: LinkIdentity | null): Promise<void> {
        if (link) await approved.set(revokedKey(key, link), true);
      }

      /**
       * Токен посадили средствами VTTG: прежняя связь больше не нужна. Иначе, сойдя, он
       * уехал бы через всю карту за старым носителем. `mount` — на кого только что сел.
       */
      function dropStale(sceneId: string, tokenId: string, mount?: string): void {
        const key = toKey(sceneId, tokenId);
        const isNewMount = mount !== undefined;
        const isBusy = changes.has(key);
        // Посадку во время другой записи не пропускаем: отмена встанет в очередь за ней.
        if (isBusy && !isNewMount) return;
        const link = activeApproval(key);
        if (!isBusy) {
          if (!link) return;
          const id = retirementKey(link);
          const isStale =
            isNewMount ||
            unsaved.get(key) === id ||
            api.moduleData.get(tokenTarget(sceneId, tokenId), id) === true;
          if (!isStale) return;
        }
        // Отменяем то, что было до посадки: прежнюю связь и ту, что в этот миг записывают.
        // Команда, начатая позже, посадку уже видела, и её связь должна остаться.
        const stale = link && retirementKey(link);
        // Ждущая команда к тому же носителю должна записать новую связь, а не поправить эту.
        if (stale) unsaved.set(key, stale);
        const active = running.get(key);
        const writer = active?.leaving === mount ? undefined : active;
        void change(sceneId, tokenId, async () => {
          const current = activeApproval(key);
          const id = current && retirementKey(current);
          const last = written.get(key);
          const isJustWritten = !!writer && last?.id === id && last?.by === writer;
          if (!current || !id || (id !== stale && !isJustWritten)) {
            if (unsaved.get(key) === stale) unsaved.delete(key);
            return;
          }
          unsaved.set(key, id);
          await revoke(key, current);
          unsaved.delete(key);
        }).catch((error: unknown) =>
          console.error(`[${api.moduleId}] Прежнее прикрепление не снялось`, error),
        );
      }

      async function attachTo(
        operation: Operation,
        sceneId: string,
        rider: SceneToken,
        carrier: SceneToken,
      ): Promise<void> {
        const rideId = rider.carriedBy?.tokenId;
        const key = toKey(sceneId, rider.id);
        const previous = activeApproval(key);
        if (rideId === carrier.id) {
          await revoke(key, previous);
          return;
        }
        if (isOn(rider, carrier)) {
          await confirmCarry(api.tokens.attach(sceneId, rider.id, carrier.id));
          await revoke(key, previous);
          return;
        }
        if (rideId) {
          operation.leaving = rideId;
          operation.left = rideId;
          await confirmCarry(api.tokens.detach(sceneId, rider.id));
          operation.leaving = undefined;
        }
        try {
          await saveLink(operation, sceneId, rider, carrier);
        } catch (error) {
          if (rideId) {
            try {
              await confirmCarry(api.tokens.attach(sceneId, rider.id, rideId));
            } catch (rollbackError) {
              throw new Error(
                `${String(error)}. Прежняя посадка не восстановилась: ${String(rollbackError)}`,
                { cause: rollbackError },
              );
            }
          }
          throw error;
        }
      }

      /** Место прикреплённого токена, не дальше края карты. */
      function placeOf(rider: SceneToken, carrier: Point, { dx, dy }: Link): Point {
        const { width = Infinity, height = Infinity } = api.scene.getCurrentScene() ?? {};
        const size = sizes.getSize(rider.id);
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
        const current = getLink(sceneId, rider.id);
        if (!current) return;
        const from = land(rider);
        const to = land(carrier);
        void change(sceneId, rider.id, async (operation) => {
          const link = getLink(sceneId, rider.id);
          if (link?.carrierId === current.carrierId && link.revision === current.revision)
            await saveLink(operation, sceneId, from, to);
        }).catch((error: unknown) => reportFailure(api, 'Не удалось прикрепить токены', error));
      }

      /** Запоминает новое место прикреплённого токена, если его выбрал мастер, а носитель стоял. */
      function settle(sceneId: string, rider: SceneToken, tokens: readonly SceneToken[]): void {
        if (rider.carriedBy || !getLanding(rider.id)?.isPlaced) return;
        const link = getLink(sceneId, rider.id);
        const carrier = tokens.find(({ id }) => id === link?.carrierId);
        if (carrier) relink(sceneId, rider, carrier);
      }

      /** Ставит прикреплённых на их места возле токена, который сдвинулся. */
      function pull(sceneId: string, carrier: SceneToken, tokens: readonly SceneToken[]): void {
        const { id: carrierId, floorId = 'base' } = carrier;
        const landing = isTeleported(carrier) ? getLanding(carrierId) : null;
        for (const rider of tokens) {
          // Его везёт VTTG.
          if (rider.carriedBy) continue;
          const link = getLink(sceneId, rider.id);
          if (link?.carrierId !== carrierId) continue;
          // Два мастера могли разом прикрепить токены друг к другу: по кругу не возим.
          if (follows(sceneId, tokens, carrierId, rider.id)) continue;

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
            api.tokens.move(sceneId, rider.id, sizes.toCenter(rider, place), {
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
          const riders = listRiders(context);
          const results = await Promise.allSettled(
            riders.map(({ id }) =>
              change(sceneId, id, async (operation) => {
                const tokens = getTokens(sceneId);
                const rider = tokens.find((token) => token.id === id);
                const carrier = tokens.find((token) => token.id === tokenId);
                if (rider && carrier && !follows(sceneId, tokens, tokenId, id))
                  await attachTo(operation, sceneId, rider, carrier);
              }),
            ),
          );
          reportRefusals(api, 'Не удалось прикрепить', results);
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
        isVisible: ({ sceneId, tokenId }) =>
          isRiding(sceneId, tokenId) || activeApproval(toKey(sceneId, tokenId)) !== null,
        async onSelect({ sceneId, tokenId }) {
          await attempt(api, 'Не удалось открепить токен', () =>
            change(sceneId, tokenId, async () => {
              const key = toKey(sceneId, tokenId);
              await revoke(key, activeApproval(key));
              if (isRiding(sceneId, tokenId))
                await confirmCarry(api.tokens.detach(sceneId, tokenId));
            }),
          );
        },
      });
      onStop(() => api.contextMenu.unregister('detach'));
    }),
};
