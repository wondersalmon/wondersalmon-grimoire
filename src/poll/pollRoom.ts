import { shallowRef, watch } from 'vue';

import { listen, withCleanups } from '../shared/scope';
import type { ChatMessage, ModuleApi } from '../shared/vttg';
import { type Poll, readPoll, sendResult } from './pollMessage';

export interface Vote {
  name: string;
  option: number;
}

/** Сколько миллисекунд итог остаётся на экране. */
export const RESULT_DURATION = 20_000;
/** Чужое голосование старше этого брошено: его автор ушёл, не закончив. */
export const STALE_AFTER = 12 * 60 * 60_000;
/** Столько ждём, пока сервер вернёт итог, прежде чем разрешить второй раз. */
const FINISH_TIMEOUT = 5000;
const MAX_VOTERS = 50;
const MAX_TEXT = 100;

const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT;

// Память вкладки. Без неё после перезагрузки забудутся отметки, остальное работает.
function load(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function save(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // Память недоступна.
  }
}

/**
 * Голосование берётся из ленты чата: его видят и те, кто зашёл позже. Голоса
 * идут сокетом автору, он их и считает.
 */
export function createPollRoom(api: ModuleApi, me: { userId: string; name: string }) {
  const current = shallowRef<Poll | null>(null);
  /** Голоса по id участника, есть только у автора. */
  const votes = shallowRef<ReadonlyMap<string, Vote>>(new Map());
  const myVote = shallowRef<number | null>(null);
  /** Голосование, итог которого уже отправлен. */
  let finishing: { id: string; until: number } | null = null;
  let resultTimer: ReturnType<typeof setTimeout> | undefined;
  const parsed = new WeakMap<ChatMessage, Poll | null>();
  let messageCount = -1;

  const isMine = (poll: Poll) => poll.authorId === me.userId;
  const voteKey = (pollId: string) => `${api.moduleId}:vote:${pollId}`;
  const hiddenKey = (pollId: string) => `${api.moduleId}:poll-hidden:${pollId}`;
  const hidden = new Set<string>();
  const isHidden = ({ id }: Poll) => hidden.has(id) || load(hiddenKey(id)) !== null;
  const isStale = (poll: Poll) => !isMine(poll) && Date.now() - poll.startedAt > STALE_AFTER;

  function send(option: number): void {
    const poll = current.value;
    if (poll) {
      api.socket.emit('poll:vote', { pollId: poll.id, ...me, option }, { to: [poll.authorId] });
    }
  }

  function refresh(changedId?: string): void {
    const messages = api.chat.getMessages();
    messageCount = messages.length;
    const polls = messages.flatMap((message) => {
      const cached = message.id === changedId ? undefined : parsed.get(message);
      if (cached !== undefined) return cached ?? [];
      const poll = readPoll(message, api.moduleId);
      parsed.set(message, poll);
      return poll ?? [];
    });
    const before = current.value;
    // Итог показываем тем, у кого голосование было на экране.
    const ended = polls.findIndex((it) => it.counts && it.id === before?.id && !isHidden(it));
    const open = polls
      // Пока итог на экране, его сменит только голосование новее.
      .slice(ended + 1)
      .filter((it) => !it.counts && !isHidden(it) && !isStale(it))
      .reverse();
    // Чужое голосование не вытесняет своё: закончить его больше некому.
    const shown = open.find(isMine) ?? open[0] ?? polls[ended] ?? null;
    if (shown?.id === before?.id && !shown?.counts === !before?.counts) return;

    current.value = shown;
    clearTimeout(resultTimer);
    if (shown?.counts) resultTimer = setTimeout(() => hide(), RESULT_DURATION);
    if (!shown || shown.id === before?.id) return;

    votes.value = new Map();
    const saved = load(voteKey(shown.id));
    myVote.value = saved === null ? null : Number(saved);
    // Страницы могли перезагрузить: голоса остались у участников. Кто загрузится
    // раньше, неизвестно, поэтому автор просит голоса, а участник шлёт и сам.
    if (isMine(shown)) api.socket.emit('poll:ask', { pollId: shown.id });
    else if (myVote.value !== null) send(myVote.value);
  }

  function hide(): void {
    if (current.value) {
      hidden.add(current.value.id);
      save(hiddenKey(current.value.id), '1');
    }
    refresh();
  }

  function takeVote(payload: unknown): void {
    const poll = current.value;
    if (typeof payload !== 'object' || payload === null) return;
    const { pollId, userId, name, option } = payload as Record<string, unknown>;
    if (!poll || poll.counts || !isMine(poll) || pollId !== poll.id) return;
    if (!isText(userId) || !isText(name) || typeof option !== 'number') return;
    if (!(option in poll.options)) return;
    if (!votes.value.has(userId) && votes.value.size >= MAX_VOTERS) return;
    votes.value = new Map(votes.value).set(userId, { name, option });
  }

  const stop = withCleanups((onStop) => {
    listen(api, onStop, 'chat:message', () => refresh());
    listen(api, onStop, 'chat:message-updated', ({ id }) => refresh(id));
    listen(api, onStop, 'chat:message-deleted', () => refresh());
    listen(api, onStop, 'chat:cleared', refresh);
    onStop(() => clearTimeout(resultTimer));
    onStop(api.socket.on('poll:vote', takeVote));
    onStop(
      api.socket.on('poll:ask', (payload) => {
        const pollId = (payload as { pollId?: unknown } | null)?.pollId;
        if (pollId === current.value?.id && myVote.value !== null) send(myVote.value);
      }),
    );
    // История чата может прийти уже после запуска модуля, и хука о ней нет.
    onStop(
      watch(
        () => api.chat.getMessages().length,
        (count) => {
          if (count !== messageCount) refresh();
        },
        { immediate: true },
      ),
    );
  });

  return {
    current,
    votes,
    myVote,
    isMine,
    vote(option: number): void {
      const poll = current.value;
      if (!poll || poll.counts || isMine(poll)) return;
      myVote.value = option;
      save(voteKey(poll.id), String(option));
      send(option);
    },
    /** Подводит итог. */
    finish(): void {
      const poll = current.value;
      if (!poll || poll.counts || !isMine(poll)) return;
      // Итог приходит с сервера не сразу, а второй щелчок написал бы его дважды.
      if (finishing?.id === poll.id && Date.now() < finishing.until) return;
      finishing = { id: poll.id, until: Date.now() + FINISH_TIMEOUT };
      const chosen = [...votes.value.values()].map(({ option }) => option);
      const counts = poll.options.map((_, index) => chosen.filter((it) => it === index).length);
      if (!sendResult(api, poll, counts)) {
        finishing = null;
        api.notifications.error('Не удалось закончить голосование', 'Итог не ушёл в чат.');
      }
    },
    hide,
    stop,
  };
}

export type PollRoom = ReturnType<typeof createPollRoom>;
