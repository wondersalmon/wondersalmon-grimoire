import { h, markRaw, onUnmounted, type ShallowRef } from 'vue';

import { reportFailure } from '../shared/report';
import type { CombatTurn, Encounter, ModuleApi, TokenMenuContext } from '../shared/vttg';
import { hasTurnLeft } from '../shared/turnOrder';
import ReminderWindow from './ReminderWindow.vue';
import { type Draft, type Due, type Reminder, schedule } from './schedule';
import type { ReminderStore } from './store';

const MENU_ITEM = 'reminder';

/** Пункт меню и окно, где напоминания ставят и убирают. */
export function addReminderEditor(
  api: ModuleApi,
  onStop: (cleanup: () => void) => void,
  {
    store,
    encounter,
    onRemove,
    onTurnMissed,
  }: {
    store: ReminderStore;
    encounter: Readonly<ShallowRef<Encounter | null>>;
    onRemove: (reminder: Reminder) => void;
    /** Пока напоминание записывалось, начался этот ход. */
    onTurnMissed: (turn: CombatTurn) => void;
  },
): void {
  const isGM = api.scene.isGM();
  const userId = api.scene.getLoggedUserId();
  const modalIds = new Set<string>();
  let isStopped = false;
  onStop(() => {
    isStopped = true;
    [...modalIds].forEach((modalId) => api.modals.close(modalId));
  });

  function findEntry({ sceneId, tokenId }: TokenMenuContext) {
    const scene = api.scene.getCurrentScene();
    const state = api.combat.getEncounter();
    if (scene?.id !== sceneId || !state?.isActive) return undefined;
    const actorId = scene.tokens.find(({ id }) => id === tokenId)?.actorId;
    const found = state.entries.find((entry) => entry.actorId === actorId);
    return isGM || found?.ownerIds?.includes(userId) ? found : undefined;
  }

  function open(actorId: string, actorName: string): void {
    const encounterId = api.combat.getEncounter()?.id;

    function plan(rounds: number): Due | null {
      const state = encounter.value;
      // Пока окно открыто, бой мог смениться, а участника — убрать.
      if (!state?.isActive || state.id !== encounterId) return null;
      if (!state.entries.some((entry) => entry.actorId === actorId)) return null;
      const turn = api.combat.getCurrentTurn();
      return schedule(state, turn, actorId, rounds, hasTurnLeft(state, actorId));
    }

    async function onAdd({ text, rounds, audience }: Draft): Promise<boolean> {
      const before = api.combat.getCurrentTurn();
      const due = plan(rounds);
      if (!due || !encounterId) return false;
      try {
        await store.add({
          ...due,
          id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
          encounterId,
          actorId,
          actorName,
          text,
          audience,
          authorId: userId ?? '',
        });
      } catch (error) {
        reportFailure(api, 'Напоминание не сохранилось', error);
        return false;
      }
      // Пока напоминание записывалось, его ход мог уже начаться.
      const turn = api.combat.getCurrentTurn();
      const isSameTurn = turn?.actorId === before?.actorId && turn?.round === before?.round;
      if (turn && !isSameTurn && !isStopped) onTurnMissed(turn);
      modalIds.delete(modalId);
      api.modals.close(modalId);
      return true;
    }

    const modalId = api.modals.open({
      title: `Напоминание: ${actorName}`,
      // Не через `props`: окно VTTG может сделать их реактивными.
      component: markRaw({
        setup() {
          onUnmounted(() => modalIds.delete(modalId));
          return () =>
            h(ReminderWindow, {
              reminders: store.reminders.value.filter((it) => it.actorId === actorId),
              plan,
              isPersonal: !isGM,
              onAdd,
              onRemove,
            });
        },
      }),
    });
    modalIds.add(modalId);
  }

  api.contextMenu.register({
    id: MENU_ITEM,
    target: 'token',
    ...(isGM && { group: 'Мастер', gmOnly: true }),
    label: 'Напомнить в бою',
    icon: 'tabler:bell',
    isVisible: (context) => findEntry(context) !== undefined,
    onSelect(context) {
      const entry = findEntry(context);
      if (entry) open(entry.actorId, entry.actorName);
    },
  });
  onStop(() => api.contextMenu.unregister(MENU_ITEM));
}
