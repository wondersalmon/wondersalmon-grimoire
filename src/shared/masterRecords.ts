import { coalesce } from './coalesce';
import { reportFailure } from './report';
import type { ModuleApi } from './vttg';

const RELOAD_PAUSE = 500;

/**
 * Записи, которые ведут только мастера, — в `api.storage`: игрок его ни читает, ни меняет.
 * О правке VTTG не сообщает, поэтому других мастеров зовём перечитать сокетом. Подделать
 * такой зов можно, но он ничего не меняет, а частые сливаются в один.
 */
export function createMasterRecords(
  api: ModuleApi,
  onStop: (cleanup: () => void) => void,
  {
    prefix,
    title,
    onChange = () => {},
  }: {
    /** Начало ключей в хранилище и имя события. */
    prefix: string;
    /** Что сказать, если прочитать не вышло. */
    title: string;
    onChange?: () => void;
  },
) {
  const event = `${prefix}changed`;
  const records = new Map<string, unknown>();
  let isStopped = false;
  onStop(() => (isStopped = true));
  /** Растёт с каждой своей правкой: чтение, начатое до неё, устарело. */
  let edits = 0;

  /** `false` — не прочитались, и об этом уже сказано. */
  async function load(): Promise<boolean> {
    try {
      let seen: number;
      let stored: Record<string, unknown>;
      do {
        seen = edits;
        stored = await api.storage.getAll();
      } while (seen !== edits && !isStopped);
      if (isStopped) return false;
      records.clear();
      for (const [key, value] of Object.entries(stored)) {
        if (key.startsWith(prefix)) records.set(key.slice(prefix.length), value);
      }
      onChange();
      return true;
    } catch (error) {
      if (!isStopped) reportFailure(api, title, error);
      return false;
    }
  }

  const announce = () => api.socket.emit(event, null, { to: 'gm' });
  onStop(api.socket.on(event, coalesce(load, RELOAD_PAUSE, onStop)));

  return {
    load,
    get: (id: string): unknown => records.get(id),
    async set(id: string, value: unknown): Promise<void> {
      await api.storage.set(prefix + id, value);
      edits += 1;
      records.set(id, value);
      announce();
    },
    async delete(id: string): Promise<void> {
      // Прочитать записи могло не выйти, поэтому сверяемся с хранилищем.
      if (!records.has(id) && (await api.storage.get(prefix + id)) == null) return;
      await api.storage.delete(prefix + id);
      edits += 1;
      records.delete(id);
      announce();
    },
  };
}

export type MasterRecords = ReturnType<typeof createMasterRecords>;
