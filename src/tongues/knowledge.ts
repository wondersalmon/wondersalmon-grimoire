import type { EntityTarget, ModuleApi, SystemLanguage, WorldEntity } from '../shared/vttg';

const DATA_KEY = 'languages';

const toTarget = (id: string): EntityTarget => ({ kind: 'actor', id });

/** Язык из своего списка мастера: названием он и отличается. */
const toLanguage = (label: string): SystemLanguage => ({ id: label.toLowerCase(), label });

export interface Spoken {
  languages: readonly SystemLanguage[];
  /** У игрока несколько персонажей, и непонятно, за кого он говорит. */
  isUnclear?: boolean;
}

/** Кто какие языки знает: по данным системы, а если она их не описывает — по отметкам мастера. */
export function createKnowledge(api: ModuleApi) {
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
    const marked = api.moduleData.get(toTarget(actorId), DATA_KEY);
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

  return {
    isOwnList,
    listAll,
    listOwn,
    listKnown,
    listSpoken,
    mapListeners,
    setKnown: (actorId: string, languageIds: string[]) =>
      api.moduleData.set(toTarget(actorId), DATA_KEY, languageIds),
  };
}

export type Knowledge = ReturnType<typeof createKnowledge>;
