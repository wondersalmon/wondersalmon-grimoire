import { createMasterRecords } from '../shared/masterRecords';
import { reportFailure } from '../shared/report';
import type { EntityTarget, ModuleApi, SystemLanguage, WorldEntity } from '../shared/vttg';

const DATA_KEY = 'languages';
/** Отметка в хранилище: прежние языки с персонажей уже перенесены. */
const MOVED = '#moved';

const toTarget = (id: string): EntityTarget => ({ kind: 'actor', id });

/** Язык из своего списка мастера: названием он и отличается. */
const toLanguage = (label: string): SystemLanguage => ({ id: label.toLowerCase(), label });

export interface Spoken {
  languages: readonly SystemLanguage[];
  /** У игрока несколько персонажей, и непонятно, за кого он говорит. */
  isUnclear?: boolean;
}

/**
 * Кто какие языки знает: по данным системы, а если она их не описывает — по отметкам мастера.
 *
 * Отметка хранится дважды. В `api.storage` — настоящая, по ней решаем, кто прочитает речь.
 * В данных персонажа — копия для игрока: по ней он выбирает, на чём говорить. Копию
 * владелец персонажа может переписать, поэтому на чужую речь она не влияет.
 */
export function createKnowledge(
  api: ModuleApi,
  onStop: (cleanup: () => void) => void,
  /** Отметки прочитаны или их сменил другой мастер. */
  onChange: () => void,
) {
  let isLoaded = false;
  let loading: Promise<boolean> | null = null;
  /** Персонажей при переносе ещё не было. */
  let isMoveDelayed = false;
  const records = api.scene.isGM()
    ? createMasterRecords(api, onStop, {
        prefix: 'languages:',
        title: 'Не удалось прочитать языки персонажей',
        // Первое чтение могло не выйти: удачное повторяет и перенос, и всё остальное.
        onChange: () => (isLoaded ? onChange() : void load()),
      })
    : null;

  function listOwn(): SystemLanguage[] {
    const labels = String(api.settings.get('languages') ?? '').split(',');
    const languages = labels
      .map((label) => label.trim())
      .filter(Boolean)
      .map(toLanguage);
    return [...new Map(languages.map((language) => [language.id, language])).values()];
  }

  const isOwnList = () => api.system.getLanguages().length === 0;
  const listAll = (): readonly SystemLanguage[] =>
    isOwnList() ? listOwn() : api.system.getLanguages();

  function listKnown({ id: actorId }: Pick<WorldEntity, 'id'>): readonly SystemLanguage[] {
    if (!isOwnList()) return api.system.getEntityLanguages(actorId);
    const marked = records ? records.get(actorId) : api.moduleData.get(toTarget(actorId), DATA_KEY);
    return Array.isArray(marked) ? listOwn().filter(({ id }) => marked.includes(id)) : [];
  }

  /**
   * На каких языках говорит существо `speakerId`. Мастер от своего имени — на любом.
   * Игрок говорит за своего персонажа: единственного узнаём сами, из нескольких он
   * должен выбрать, иначе `isUnclear`.
   */
  function listSpoken(speakerId: string | null): Spoken {
    const actors = api.scene.getAllActors();
    if (api.scene.isGM()) {
      // Отметить языки можно только персонажу, про существо свой список не знает.
      const isUnknown = isOwnList() && !actors.some(({ id }) => id === speakerId);
      return { languages: !speakerId || isUnknown ? listAll() : listKnown({ id: speakerId }) };
    }
    const userId = api.scene.getLoggedUserId();
    const mine = actors.filter(({ ownerIds }) => userId && ownerIds?.includes(userId));
    const speaker = mine.find(({ id }) => id === speakerId) ?? (mine.length === 1 ? mine[0] : null);
    return speaker
      ? { languages: listKnown(speaker) }
      : { languages: [], isUnclear: mine.length > 1 };
  }

  /** Язык → участники, чьи персонажи его знают. */
  function mapListeners(): Record<string, string[]> {
    const listeners = new Map<string, Set<string>>();
    for (const entity of api.scene.getAllActors()) {
      if (!entity.ownerIds?.length) continue;
      for (const { id } of listKnown(entity)) {
        const users = listeners.get(id) ?? new Set();
        entity.ownerIds.forEach((userId) => users.add(userId));
        listeners.set(id, users);
      }
    }
    // Порядок постоянный, чтобы одинаковые списки совпадали и текстом.
    return Object.fromEntries([...listeners].sort().map(([id, users]) => [id, [...users].sort()]));
  }

  /** До 0.2.0 языки лежали только в данных персонажа: один раз переносим их к мастеру. */
  async function adopt(): Promise<void> {
    const actors = api.scene.getAllActors();
    if (!records || !isOwnList() || records.get(MOVED)) return;
    isMoveDelayed = actors.length === 0;
    if (isMoveDelayed) return;
    const adopted: string[] = [];
    for (const { id, name = 'без имени' } of actors) {
      const marked = api.moduleData.get(toTarget(id), DATA_KEY);
      if (!Array.isArray(marked) || marked.length === 0 || records.get(id)) continue;
      await records.set(id, marked);
      adopted.push(name);
    }
    await records.set(MOVED, true);
    if (adopted.length > 0) {
      api.notifications.info(
        'Проверьте языки персонажей',
        `Раньше их мог изменить и владелец персонажа. Перенесены: ${adopted.join(', ')}`,
      );
    }
  }

  async function readRecords(): Promise<boolean> {
    if (!records || !(await records.load())) return false;
    try {
      await adopt();
    } catch (error) {
      reportFailure(api, 'Не удалось перенести языки персонажей', error);
    }
    isLoaded = true;
    onChange();
    return true;
  }

  /** Читает отметки. `false` — не вышло, и об этом уже сказано. Одновременные вызовы — одно чтение. */
  function load(): Promise<boolean> {
    loading ??= readRecords().finally(() => (loading = null));
    return loading;
  }

  return {
    load,
    /** Персонажи появились позже модуля: переносим их языки теперь. */
    adoptLate(): void {
      if (isMoveDelayed && api.scene.getAllActors().length > 0) void load();
    },
    /** Можно ли уже решать, кто поймёт речь. */
    isReady: () => !isOwnList() || isLoaded,
    isOwnList,
    listAll,
    listOwn,
    listKnown,
    listSpoken,
    mapListeners,
    /** `false` — отметка сохранилась, но её копия до игрока не дошла: об этом уже сказано. */
    async setKnown(actorId: string, languageIds: string[]): Promise<boolean> {
      await records?.set(actorId, languageIds);
      // Сразу: забытый язык не должен читаться, даже если с копией не выйдет.
      onChange();
      try {
        await api.moduleData.set(toTarget(actorId), DATA_KEY, languageIds);
        return true;
      } catch (error) {
        reportFailure(api, 'Игрок пока видит прежние языки. Сохраните ещё раз', error);
        return false;
      }
    },
  };
}

export type Knowledge = ReturnType<typeof createKnowledge>;
