import { shallowRef } from 'vue';

import type { ModuleApi } from '../shared/vttg';
import { parseReminder, type Reminder } from './schedule';
import type { ReminderStore } from './store';

/** Личная настройка: у каждого участника своя, хранится в мире. */
export const PERSONAL_KEY = 'my-reminders';
/** Строковую настройку длиннее 500 знаков VTTG не принимает. */
const MAX_LENGTH = 500;

/** Имени и автора не пишем: места мало, а имя знает бой. */
const pack = (reminders: readonly Reminder[]): string =>
  reminders.length === 0
    ? ''
    : JSON.stringify(
        reminders.map(({ id, encounterId, actorId, round, lastRound, text }) => [
          id,
          encounterId,
          actorId,
          round,
          lastRound,
          text,
        ]),
      );

function unpack(value: unknown): Reminder[] {
  if (typeof value !== 'string' || value === '') return [];
  try {
    const rows: unknown = JSON.parse(value);
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((row: unknown) => {
      if (!Array.isArray(row)) return [];
      const [id, encounterId, actorId, round, lastRound, text] = row as unknown[];
      return parseReminder({ id, encounterId, actorId, round, lastRound, text }) ?? [];
    });
  } catch {
    return [];
  }
}

/** Напоминания игрока самому себе. `api.storage` доступен только мастеру. */
export function createPersonalStore(api: ModuleApi): ReminderStore {
  const read = () => unpack(api.settings.get(PERSONAL_KEY));
  const reminders = shallowRef<readonly Reminder[]>([]);
  const gone = new Set<string>();
  let queue: Promise<unknown> = Promise.resolve();

  /** Записи идут по одной: каждая сохраняет список целиком. */
  function save(change: (before: readonly Reminder[]) => readonly Reminder[]): Promise<void> {
    const result = queue.then(async () => {
      const next = change(read()).filter((it) => !gone.has(it.id));
      const packed = pack(next);
      if (packed.length > MAX_LENGTH) {
        throw new Error('Больше не помещается. Уберите старое напоминание или сократите текст');
      }
      await api.settings.set(PERSONAL_KEY, packed);
      reminders.value = next;
    });
    queue = result.catch(() => {});
    return result;
  }

  return {
    reminders,
    load: async () => void (reminders.value = read().filter((it) => !gone.has(it.id))),
    add: (reminder) => save((before) => [...before, reminder]),
    async remove({ id }) {
      gone.add(id);
      reminders.value = reminders.value.filter((it) => it.id !== id);
      try {
        await save((before) => before);
      } catch (error) {
        gone.delete(id);
        reminders.value = read().filter((it) => !gone.has(it.id));
        throw error;
      }
      return 'removed';
    },
    onForeignChange: (handler) => api.settings.onChange(PERSONAL_KEY, handler),
  };
}
