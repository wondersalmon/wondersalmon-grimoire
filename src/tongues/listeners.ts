import { coalesce } from '../shared/coalesce';
import { isRecord, parseJson } from '../shared/guards';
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
  const packed = parseJson(value);
  if (!isRecord(packed) || !Array.isArray(packed.users) || !isRecord(packed.languages)) return null;
  const { users, languages } = packed as unknown as Packed;
  return Object.fromEntries(
    Object.entries(languages).map(([id, marks]) => [
      id,
      [...String(marks)].flatMap((mark) => users[mark.charCodeAt(0) - 48] ?? []),
    ]),
  );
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
    // Без отметок мастера список вышел бы пустым и на время отобрал бы языки у всех.
    if (!knowledge.isReady()) return;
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
    if (isGM && !knowledge.isReady()) void knowledge.load();
    else if (isGM) void publish();
    else api.socket.emit('listeners:ask', null, { to: 'gm' });
  };

  /**
   * Персонаж меняется пачками, а сбор списка обходит всех. Первую перемену сохраняем сразу:
   * забывший язык не должен читать чужую речь. Остальные — одним разом в конце пачки.
   */
  const publishSoon = coalesce(publish, PUBLISH_DELAY, onStop);

  onStop(
    api.socket.on('listeners:ask', () => {
      if (isGM) publishSoon();
    }),
  );
  refresh();

  return {
    isGM,
    refresh,
    publishSoon,
    /** `null` — мастер ещё не собрал список, и решать не по чему. */
    whoKnows(languageId: string): string[] | null {
      if (!isGM) {
        const saved = readListeners(api.settings.get(SETTING));
        return saved && (saved[languageId] ?? []);
      }
      return knowledge.isReady() ? (knowledge.mapListeners()[languageId] ?? []) : null;
    },
  };
}
