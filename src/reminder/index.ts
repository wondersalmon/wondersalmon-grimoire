import { h, markRaw, shallowRef } from 'vue';

import type { Feature } from '../shared/featureRunner';
import { reportFailure } from '../shared/report';
import { listen, withCleanups } from '../shared/scope';
import type { CombatTurn, Encounter, TokenMenuContext } from '../shared/vttg';
import { createPersonalStore } from './personalStore';
import ReminderWindow from './ReminderWindow.vue';
import { type Draft, type Due, isDue, type Reminder, schedule } from './schedule';
import { createReminderStore, type Removal } from './store';

const ID = 'reminder';
/** Столько другие мастера ждут сообщения автора, прежде чем написать за него. */
export const AUTHOR_DELAY = 3000;

/**
 * Напоминания: текст и число раундов у участника боя. Срабатывают в начале его
 * хода уведомлением и, если выбрано, сообщением в чате. Сработавшее удаляется,
 * поэтому откат хода назад его не повторяет. Мастер ставит их всем, игрок — только
 * своим персонажам: их видит он один, и в чат они не пишут.
 */
export const reminder: Feature = {
  key: ID,
  start: (api) =>
    withCleanups((onStop) => {
      const isGM = api.scene.isGM();
      const userId = api.scene.getLoggedUserId();
      if (!isGM && !userId) return;

      const store = isGM ? createReminderStore(api) : createPersonalStore(api);
      const encounter = shallowRef<Encounter | null>(api.combat.getEncounter());
      const timers = new Set<ReturnType<typeof setTimeout>>();
      const modalIds = new Set<string>();
      let isLoaded = false;
      /** Ход, который шёл до загрузки страницы: `turn-started` о нём не придёт. */
      let isCaughtUp = false;
      let isStopped = false;
      onStop(() => {
        isStopped = true;
        timers.forEach(clearTimeout);
        modalIds.forEach((modalId) => api.modals.close(modalId));
      });

      async function drop(it: Reminder): Promise<Removal | 'failed'> {
        try {
          return await store.remove(it);
        } catch (error) {
          if (!isStopped) reportFailure(api, 'Не удалось убрать напоминание', error);
          return 'failed';
        }
      }

      /** Сработавшие. Запись, которую не удалось стереть, второй раз не сработает. */
      const fired = new Set<string>();
      /** Чьё удаление уже не вышло: пробуем снова, но больше об этом не говорим. */
      const stuck = new Set<string>();
      /** Стирает ненужное без участия человека. */
      async function sweep(it: Reminder): Promise<Removal | 'failed'> {
        if (!stuck.has(it.id)) {
          const removal = await drop(it);
          if (removal === 'failed') stuck.add(it.id);
          return removal;
        }
        try {
          return await store.remove(it);
        } catch {
          return 'failed';
        }
      }

      function send({ id, text, audience }: Reminder): void {
        const isSent = api.chat
          .getMessages()
          .some(({ moduleData }) => moduleData?.[api.moduleId]?.[ID] === id);
        if (isSent) return;
        try {
          // Без имени участника: игроки могут его ещё не знать.
          const messageId = api.chat.sendMessage(
            `Напоминание: ${text}`,
            'text',
            undefined,
            undefined,
            {
              speakerEntityId: null,
              gmOnly: audience === 'gm',
              moduleData: { [api.moduleId]: { [ID]: id } },
              blocks: [{ icon: 'tabler:bell', title: 'Напоминание', rows: [{ name: text }] }],
            },
          );
          if (messageId === null) throw new Error('Сообщение не отправилось');
        } catch (error) {
          reportFailure(api, 'Напоминание не попало в чат', error);
        }
      }

      const findName = (actorId: string): string | undefined =>
        encounter.value?.entries.find((entry) => entry.actorId === actorId)?.actorName;

      async function fire(due: Reminder): Promise<void> {
        // Сначала убрать: сбой уведомления не должен повторить напоминание.
        fired.add(due.id);
        const removal = sweep(due);
        const actorName = due.actorName || findName(due.actorId);
        api.notifications.info(actorName ? `Напоминание: ${actorName}` : 'Напоминание', due.text);
        if (due.audience === 'none') return;
        if (due.authorId === userId) {
          send(due);
          return;
        }
        // Уведомление видит каждый мастер, а сообщение в чате нужно одно. Записи уже
        // нет — её убрал автор: напоминание сработало у него или отменено.
        // Если же стереть не вышло, автора может не быть на связи: пишем и тогда.
        if ((await removal) === 'gone' || isStopped) return;
        const timer = setTimeout(
          () => {
            timers.delete(timer);
            send(due);
          },
          AUTHOR_DELAY * (1 + Math.random()),
        );
        timers.add(timer);
      }

      function check(turn: CombatTurn): void {
        const state = api.combat.getEncounter();
        const entries = state?.id === turn.encounterId ? state.entries : null;
        const due = store.reminders.value.filter(
          (it) => !fired.has(it.id) && isDue(it, turn, entries),
        );
        for (const it of due) void fire(it);
      }

      /**
       * Стирает напоминания прошлых боёв и проверяет ход, начатый без нас.
       * Законченный бой ещё не прошлый: мастер может продолжить его с тем же id.
       */
      function catchUp(): void {
        const state = encounter.value;
        // После входа в мир бой приходит не сразу: `null` ещё не значит, что его нет.
        if (!isLoaded || !state) return;
        const old = store.reminders.value.filter(
          (it) => it.encounterId !== state.id || fired.has(it.id),
        );
        for (const it of old) void sweep(it);
        if (isCaughtUp) return;
        isCaughtUp = true;
        const turn = api.combat.getCurrentTurn();
        if (turn) check(turn);
      }

      async function load(): Promise<void> {
        try {
          await store.load();
        } catch (error) {
          if (!isStopped) reportFailure(api, 'Не удалось прочитать напоминания', error);
        }
        if (isStopped) return;
        // И после сбоя: новые напоминания этой вкладки должны работать.
        isLoaded = true;
        catchUp();
      }

      listen(api, onStop, 'combat:updated', (state) => {
        encounter.value = state;
        catchUp();
      });
      listen(api, onStop, 'combat:turn-started', (turn) => {
        // Пока список не прочитан, этот ход проверит `catchUp`.
        if (isLoaded) check(turn);
      });
      onStop(store.onForeignChange(() => void load()));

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
          return schedule(state, api.combat.getCurrentTurn(), actorId, rounds);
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
          if (turn && !isSameTurn && !isStopped) check(turn);
          modalIds.delete(modalId);
          api.modals.close(modalId);
          return true;
        }

        const modalId = api.modals.open({
          title: `Напоминание: ${actorName}`,
          // Не через `props`: окно VTTG может сделать их реактивными.
          component: markRaw({
            render: () =>
              h(ReminderWindow, {
                reminders: store.reminders.value.filter((it) => it.actorId === actorId),
                plan,
                isPersonal: !isGM,
                onAdd,
                onRemove: (it: Reminder) => void drop(it),
              }),
          }),
        });
        modalIds.add(modalId);
      }

      api.contextMenu.register({
        id: ID,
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
      onStop(() => api.contextMenu.unregister(ID));

      void load();
    }),
};
