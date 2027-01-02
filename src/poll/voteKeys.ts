import { isRecord, isText, parseJson } from '../shared/guards';
import { tabMemory } from '../shared/tabMemory';

const MAX_KEY = 64;

/** `taken` — от имени участника уже голосовали с другим ключом. */
type KeyCheck = 'accepted' | 'taken' | 'invalid';

/** `crypto.randomUUID` есть только на HTTPS, а стол часто открывают по адресу в сети. */
function createKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Ключи голосов. Отправителя VTTG не называет, поэтому участник подписывает голос ключом,
 * который знают только он и автор голосования: с другим ключом голос уже не сменить.
 */
export function createVoteKeys(moduleId: string) {
  const ownName = (pollId: string) => `${moduleId}:vote-key:${pollId}`;
  const knownName = (pollId: string) => `${moduleId}:voter-keys:${pollId}`;
  /** На случай, когда память вкладки запрещена. */
  const own = new Map<string, string>();
  /** Ключи проголосовавших по id участника, есть только у автора. */
  let known = new Map<string, string>();

  return {
    /** Свой ключ для этого голосования. */
    own(pollId: string): string {
      const key = own.get(pollId) ?? tabMemory.load(ownName(pollId)) ?? createKey();
      own.set(pollId, key);
      tabMemory.save(ownName(pollId), key);
      return key;
    },
    /** Автор вспоминает ключи после перезагрузки: иначе чужой голос заняли бы заново. */
    restore(pollId: string): void {
      const saved = parseJson(tabMemory.load(knownName(pollId)));
      const entries = isRecord(saved) ? Object.entries(saved) : [];
      known = new Map(
        entries.filter((entry): entry is [string, string] => isText(entry[1], MAX_KEY)),
      );
    },
    /** Сверяет ключ с первым, который пришёл от участника, а первый запоминает. */
    check(pollId: string, userId: string, key: unknown, maxVoters: number): KeyCheck {
      if (!isText(key, MAX_KEY)) return 'invalid';
      const expected = known.get(userId);
      if (expected !== undefined) return expected === key ? 'accepted' : 'taken';
      if (known.size >= maxVoters) return 'invalid';
      known.set(userId, key);
      tabMemory.save(knownName(pollId), JSON.stringify(Object.fromEntries(known)));
      return 'accepted';
    },
    forget(pollId: string): void {
      own.delete(pollId);
      tabMemory.forget(ownName(pollId));
      tabMemory.forget(knownName(pollId));
    },
  };
}
