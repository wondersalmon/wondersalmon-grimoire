import { computed, shallowRef, watch } from 'vue';

import type { Feature } from '../shared/featureRunner';
import { watchChoice } from '../shared/look';
import { prefersReducedMotion } from '../shared/motion';
import { withCleanups } from '../shared/scope';
import type { CombatTurn, PixiGraphics, TokenDecorationContext } from '../shared/vttg';
import { createDefeatedTracker } from '../defeated';
import { findNextEntry } from '../turnOrder';
import { ringLook, SPIN_TIME } from './look';

const DECORATION = 'turn-ring';
const CURRENT_ALPHA = 0.95;
const NEXT_ALPHA = 0.35;

/**
 * Яркое кольцо вокруг токена, чей сейчас ход, полупрозрачное — вокруг следующего,
 * и уведомление «Вы ходите следующим». Кольцо — украшение токена, поэтому прячется
 * вместе с ним: в тумане и у скрытого от игроков токена его не видно.
 */
export const turnRing: Feature = {
  key: DECORATION,
  start: (api) =>
    withCleanups((onStop) => {
      const rings = new Map<TokenDecorationContext, PixiGraphics>();
      const defeated = createDefeatedTracker(api, 'turn-health');
      onStop(defeated.stop);
      const shape = watchChoice(api, onStop, 'turn-ring-shape', ringLook['turn-ring-shape']);
      const color = watchChoice(api, onStop, 'turn-ring-color', ringLook['turn-ring-color']);
      const width = watchChoice(api, onStop, 'turn-ring-width', ringLook['turn-ring-width']);

      /** Бой в API не реактивный: счётчик растёт с каждым его событием. */
      const changes = shallowRef(0);
      const nextActorId = computed(() => {
        void changes.value;
        const turn = api.combat.getCurrentTurn();
        const encounter = api.combat.getEncounter();
        if (!turn || encounter?.id !== turn.encounterId) return null;
        return findNextEntry(encounter, turn.actorId, defeated.isDefeated)?.actorId ?? null;
      });

      /** Ход, о котором ещё не сообщили. */
      let fresh: CombatTurn | null = null;
      /**
       * Кто уже ходил в самом дальнем раунде боя: откат мастером назад уведомлений
       * не повторяет. Место в очереди не годится, оно сдвигается с уходом выбывших.
       */
      let reached = { encounterId: '', round: 0, actorIds: new Set<string>() };

      function draw({ getToken, getSize }: TokenDecorationContext, ring: PixiGraphics): void {
        ring.clear();
        const actorId = getToken()?.actorId;
        if (!actorId) return;
        const isCurrent = api.combat.getCurrentTurn()?.actorId === actorId;
        if (!isCurrent && nextActorId.value !== actorId) return;

        const half = getSize() / 2;
        ring.pivot.set(half, half);
        ring.position.set(half, half);
        if (!shape.value.isSpinning) ring.rotation = 0;
        shape.value.draw(ring, half, {
          color: color.value,
          width: width.value,
          alpha: isCurrent ? CURRENT_ALPHA : NEXT_ALPHA,
        });
      }

      function warnNext(): void {
        const encounter = api.combat.getEncounter();
        // Ход и состояние боя приходят отдельно: ждём, пока они сойдутся.
        if (!fresh || !encounter || encounter.id !== fresh.encounterId) return;
        const turn = api.combat.getCurrentTurn();
        if (turn?.actorId !== fresh.actorId || turn.round !== fresh.round) return;
        fresh = null;

        const { id, round } = encounter;
        if (reached.encounterId !== id || round > reached.round) {
          reached = { encounterId: id, round, actorIds: new Set() };
        }
        if (round < reached.round || reached.actorIds.has(turn.actorId)) return;
        reached.actorIds.add(turn.actorId);

        const userId = api.scene.getLoggedUserId();
        const next = findNextEntry(encounter, turn.actorId, defeated.isDefeated);
        if (!userId || !next?.ownerIds?.includes(userId)) return;
        // Владелец мог и не знать имени: в трекере оно скрыто и от него.
        api.notifications.info('Вы ходите следующим', next.nameHidden ? undefined : next.actorName);
      }

      const drawAll = () =>
        rings.forEach((ring, context) => {
          // Со сменой сцены VTTG уничтожает рисунки, но уборку украшения не вызывает.
          if (ring.destroyed) rings.delete(context);
          else draw(context, ring);
        });

      function refresh(): void {
        changes.value += 1;
        drawAll();
        warnNext();
      }

      api.canvas.registerTokenDecoration({
        id: DECORATION,
        layer: 'below',
        create(context) {
          const ring = new context.pixi.Graphics();
          context.container.addChild(ring);
          rings.set(context, ring);
          draw(context, ring);
          context.onTick((deltaMs) => {
            if (ring.destroyed || !shape.value.isSpinning || prefersReducedMotion()) return;
            ring.rotation += (deltaMs / SPIN_TIME) * Math.PI * 2;
          });
          return () => rings.delete(context);
        },
        update(context) {
          const ring = rings.get(context);
          if (ring) draw(context, ring);
        },
      });
      onStop(() => api.canvas.unregisterTokenDecoration(DECORATION));

      const hookIds = [
        api.hooks.on('combat:turn-started', (turn) => {
          fresh = turn;
          refresh();
        }),
        api.hooks.on('combat:updated', refresh),
        api.hooks.on('combat:ended', refresh),
      ];
      onStop(() => hookIds.forEach((hookId) => api.hooks.off(hookId)));
      // Следующий мог выбыть и посреди чужого хода.
      onStop(watch(nextActorId, drawAll));
      onStop(watch([shape, color, width], drawAll));
    }),
};
