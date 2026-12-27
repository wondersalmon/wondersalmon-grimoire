import { reportFailure } from '../shared/report';
import type { ModuleApi } from '../shared/vttg';
import type { Knowledge } from './knowledge';

const SETTING = 'listeners';
/** Строку длиннее примерно 500 символов VTTG в настройку не записывает. */
const MAX_LENGTH = 490;
export const PUBLISH_DELAY = 250;

type Listeners = Record<string, string[]>;

/** Участники записаны один раз, у языка — их номера, по знаку на каждого. */
interface Packed {
  users: string[];
  languages: Record<string, string>;
}

function pack(entries: [string, string[]][]): string {
  const users = [...new Set(entries.flatMap(([, userIds]) => userIds))].sort();
  const languages = Object.fromEntries(
    entries.map(([id, userIds]) => [
      id,
      userIds.map((userId) => String.fromCharCode(48 + users.indexOf(userId))).join(''),
    ]),
  );
  return JSON.stringify({ users, languages } satisfies Packed);
}

/** Не поместившийся язык лучше не записать вовсе: его поймут не все, зато лишние не прочитают. */
function packToFit(listeners: Listeners) {
  const entries = Object.entries(listeners);
  const dropped: string[] = [];
  let value = pack(entries);
  while (value.length > MAX_LENGTH) {
    dropped.unshift(entries.pop()![0]);
    value = pack(entries);
  }
  return { value, dropped };
}

function readListeners(value: unknown): Listeners | null {
  if (typeof value !== 'string' || !value) return null;
  try {
    const { users, languages } = JSON.parse(value) as Packed;
    return Object.fromEntries(
      Object.entries(languages).map(([id, marks]) => [
        id,
        [...marks].flatMap((mark) => users[mark.charCodeAt(0) - 48] ?? []),
      ]),
    );
  } catch {
    return null;
  }
}

/**
 * Кто поймёт речь. Игроку VTTG может не показывать чужих персонажей, поэтому
 * список собирает мастер. Лежит он в настройке мира, а не идёт сокетом: сокетом
 * любой игрок мог бы прислать поддельный список и прочитать чужую речь.
 */
export function createListeners(
  api: ModuleApi,
  onStop: (cleanup: () => void) => void,
  knowledge: Knowledge,
) {
  const isGM = api.scene.isGM();

  let lastDropped = '';
  /** Предупреждает один раз, пока набор не поместившихся языков не изменится. */
  function reportDropped(dropped: string[]): void {
    const languages = knowledge.listAll();
    const labels = dropped
      .map((id) => languages.find((it) => it.id === id)?.label ?? id)
      .join(', ');
    if (labels && labels !== lastDropped) {
      api.notifications.warning(
        'Список языков не поместился',
        `Речь игроков на них поймут только автор и мастер: ${labels}`,
      );
    }
    lastDropped = labels;
  }

  async function publish(): Promise<void> {
    const { value, dropped } = packToFit(knowledge.mapListeners());
    reportDropped(dropped);
    if (value === api.settings.get(SETTING)) return;
    try {
      await api.settings.set(SETTING, value);
    } catch (error) {
      reportFailure(api, 'Не удалось сохранить, кто знает языки', error);
    }
  }

  /** Мастер обновляет список, игрок просит его это сделать. */
  const refresh = () => {
    if (isGM) void publish();
    else api.socket.emit('listeners:ask', null, { to: 'gm' });
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  onStop(() => clearTimeout(timer));
  let hasMore = false;
  /**
   * Персонаж меняется пачками, а сбор списка обходит всех. Первую перемену сохраняем сразу:
   * забывший язык не должен читать чужую речь. Остальные — одним разом в конце пачки.
   */
  function publishSoon(): void {
    if (timer !== undefined) {
      hasMore = true;
      return;
    }
    void publish();
    timer = setTimeout(() => {
      timer = undefined;
      if (!hasMore) return;
      hasMore = false;
      publishSoon();
    }, PUBLISH_DELAY);
  }

  onStop(
    api.socket.on('listeners:ask', () => {
      if (isGM) void publish();
    }),
  );
  refresh();

  return {
    isGM,
    refresh,
    publishSoon,
    whoKnows(languageId: string): string[] {
      // Мастер ещё не собрал список: судим по тем, кого видно отсюда.
      const saved = isGM ? null : readListeners(api.settings.get(SETTING));
      return (saved ?? knowledge.mapListeners())[languageId] ?? [];
    },
  };
}
