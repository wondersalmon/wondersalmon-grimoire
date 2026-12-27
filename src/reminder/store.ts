import { type ShallowRef, shallowRef } from 'vue';

import type { ModuleApi } from '../shared/vttg';
import { parseReminder, type Reminder } from './schedule';

const PREFIX = 'reminder-';
const CHANGED = 'reminders-changed';

/** `gone` — записи уже не было: её убрал другой мастер. */
export type Removal = 'removed' | 'gone';

export interface ReminderStore {
  reminders: Readonly<ShallowRef<readonly Reminder[]>>;
  load(): Promise<void>;
  /** Напоминание появляется в списке, только когда записалось. */
  add(reminder: Reminder): Promise<void>;
  /**
   * Из списка убирает сразу, а если запись стереть не вышло, возвращает её туда и
   * бросает ошибку.
   */
  remove(reminder: Reminder): Promise<Removal>;
  /** Список изменился не здесь: у другого мастера или в другой вкладке. */
  onForeignChange(handler: () => void): () => void;
}

/**
 * Напоминания в `api.storage`: его читает и пишет только мастер. Каждое под
 * своим ключом, чтобы два мастера не затирали записи друг друга. О правке в
 * хранилище VTTG не сообщает, поэтому второго мастера зовём перечитать сокетом:
 * подделка такого события ничего не меняет.
 */
export function createReminderStore(api: ModuleApi): ReminderStore {
  const reminders = shallowRef<readonly Reminder[]>([]);
  /** Убранные: чтение, начатое раньше удаления, их не вернёт. */
  const gone = new Set<string>();
  let queue: Promise<unknown> = Promise.resolve();

  /** Обращения к хранилищу идут по одному. */
  function enqueue<Result>(action: () => Promise<Result>): Promise<Result> {
    const result = queue.then(action);
    queue = result.catch(() => {});
    return result;
  }

  const announce = () => api.socket.emit(CHANGED, null, { to: 'gm' });

  return {
    reminders,
    load: () =>
      enqueue(async () => {
        const stored = Object.entries(await api.storage.getAll())
          .filter(([key]) => key.startsWith(PREFIX))
          // Ключ важнее поля: по нему запись потом удаляют.
          .map(([key, value]) => {
            const reminder = parseReminder(value);
            return reminder && { ...reminder, id: key.slice(PREFIX.length) };
          });
        reminders.value = stored.filter((it): it is Reminder => !!it && !gone.has(it.id));
      }),
    add: (reminder) =>
      enqueue(async () => {
        await api.storage.set(PREFIX + reminder.id, reminder);
        reminders.value = [...reminders.value, reminder];
        announce();
      }),
    remove(reminder) {
      const { id } = reminder;
      gone.add(id);
      reminders.value = reminders.value.filter((it) => it.id !== id);
      return enqueue(async () => {
        const key = PREFIX + id;
        try {
          const isGone = (await api.storage.get(key)) == null;
          if (!isGone) await api.storage.delete(key);
          // Чтения идут в той же очереди: следующее этой записи уже не найдёт.
          gone.delete(id);
          if (isGone) return 'gone';
        } catch (error) {
          gone.delete(id);
          reminders.value = [...reminders.value, reminder];
          throw error;
        }
        announce();
        return 'removed';
      });
    },
    onForeignChange: (handler) => api.socket.on(CHANGED, handler),
  };
}
