import { shallowRef, watch } from 'vue';

import { isRecord, isText } from '../shared/guards';
import { watchMasters } from '../shared/masters';
import { listen, withCleanups } from '../shared/scope';
import { tabMemory } from '../shared/tabMemory';
import type { ChatMessage, ModuleApi } from '../shared/vttg';
import { type Poll, readPoll, sendResult } from './pollMessage';
import { createVoteKeys } from './voteKeys';

interface Vote {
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

/**
 * Голосование берётся из ленты чата: его видят и те, кто зашёл позже. Голоса
 * идут сокетом автору, он их и считает. Верим только вопросам мастеров.
 */
export function createPollRoom(api: ModuleApi, me: { userId: string; name: string }) {
  const current = shallowRef<Poll | null>(null);
  /** Голоса по id участника, есть только у автора. */
  const votes = shallowRef<ReadonlyMap<string, Vote>>(new Map());
  const myVote = shallowRef<number | null>(null);
  /** Участник свернул открытый вопрос в плашку. */
  const isCollapsed = shallowRef(false);
  /** Голосование, итог которого уже отправлен. */
  let finishing: { id: string; until: number } | null = null;
  let resultTimer: ReturnType<typeof setTimeout> | undefined;
  const parsed = new WeakMap<ChatMessage, Poll | null>();
  let messageCount = -1;
  let isMaster: ReturnType<typeof watchMasters> = () => false;

  const isMine = (poll: Poll) => poll.authorId === me.userId;
  const keys = createVoteKeys(api.moduleId);
  const voteKey = (pollId: string) => `${api.moduleId}:vote:${pollId}`;
  const hiddenKey = (pollId: string) => `${api.moduleId}:poll-hidden:${pollId}`;
  const hidden = new Set<string>();
  const isHidden = ({ id }: Poll) => hidden.has(id) || tabMemory.load(hiddenKey(id)) !== null;
  const isStale = (poll: Poll) => !isMine(poll) && Date.now() - poll.startedAt > STALE_AFTER;

  function send(option: number): void {
    const poll = current.value;
    if (poll) {
      const vote = { pollId: poll.id, ...me, option, key: keys.own(poll.id) };
      api.socket.emit('poll:vote', vote, { to: [poll.authorId] });
    }
  }

  function refresh(changedId?: string): void {
    const messages = api.chat.getMessages();
    messageCount = messages.length;
    const polls = messages.flatMap((message) => {
      let poll = message.id === changedId ? undefined : parsed.get(message);
      if (poll === undefined) {
        poll = readPoll(message, api.moduleId);
        parsed.set(message, poll);
      }
      return poll && isMaster(poll.authorId) ? poll : [];
    });
    const before = current.value;
    // Итог показываем тем, у кого голосование было на экране.
    const ended = polls.findIndex((it) => it.counts && it.id === before?.id && !isHidden(it));
    const isOpen = (it: Poll) => !it.counts && !isStale(it);
    const open = polls
      // Пока итог на экране, его сменит только голосование новее.
      .slice(ended + 1)
      .filter((it) => isOpen(it) && !isHidden(it))
      .reverse();
    // Чужое голосование не вытесняет своё: закончить его больше некому. Свёрнутое
    // ждёт плашкой, пока на экране нет другого.
    const shown =
      open.find(isMine) ??
      open[0] ??
      polls[ended] ??
      polls.filter((it) => isOpen(it) && isHidden(it)).at(-1) ??
      null;
    isCollapsed.value = !!shown && isHidden(shown);
    if (shown?.id === before?.id && !shown?.counts === !before?.counts) return;

    current.value = shown;
    clearTimeout(resultTimer);
    if (shown?.counts) {
      resultTimer = setTimeout(() => hide(), RESULT_DURATION);
      tabMemory.forget(voteKey(shown.id));
      keys.forget(shown.id);
    }
    if (!shown || shown.id === before?.id) return;

    votes.value = new Map();
    const saved = Number(tabMemory.load(voteKey(shown.id)) ?? NaN);
    myVote.value = saved in shown.options ? saved : null;
    // Страницы могли перезагрузить: голоса остались у участников. Кто загрузится
    // раньше, неизвестно, поэтому автор просит голоса, а участник шлёт и сам.
    if (isMine(shown)) {
      keys.restore(shown.id);
      api.socket.emit('poll:ask', { pollId: shown.id });
    } else if (myVote.value !== null) send(myVote.value);
  }

  /** Закрывает итог, а открытый вопрос сворачивает в плашку: на него ещё можно ответить. */
  function hide(): void {
    if (current.value) {
      const { id, counts } = current.value;
      hidden.add(id);
      // Законченное голосование после перезагрузки и так не покажется.
      if (counts) tabMemory.forget(hiddenKey(id));
      else tabMemory.save(hiddenKey(id), '1');
    }
    refresh();
  }

  /** Разворачивает вопрос из плашки. */
  function expand(): void {
    if (!current.value) return;
    hidden.delete(current.value.id);
    tabMemory.forget(hiddenKey(current.value.id));
    refresh();
  }

  function takeVote(payload: unknown): void {
    const poll = current.value;
    if (!isRecord(payload)) return;
    const { pollId, userId, name, option, key } = payload;
    if (!poll || poll.counts || !isMine(poll) || pollId !== poll.id) return;
    if (!isText(userId, MAX_TEXT) || !isText(name, MAX_TEXT) || typeof option !== 'number') return;
    if (!(option in poll.options)) return;
    const check = keys.check(poll.id, userId, key, MAX_VOTERS);
    if (check === 'taken') api.socket.emit('poll:refused', { pollId, key }, { to: [userId] });
    if (check !== 'accepted') return;
    votes.value = new Map(votes.value).set(userId, { name, option });
  }

  /** Голос не засчитан. Ключ в ответе свой, значит, отвечает автор, а не шутник. */
  function takeRefusal(payload: unknown): void {
    const poll = current.value;
    if (!poll || poll.counts || myVote.value === null || !isRecord(payload)) return;
    if (payload.pollId !== poll.id || payload.key !== keys.own(poll.id)) return;
    myVote.value = null;
    tabMemory.forget(voteKey(poll.id));
    api.notifications.warning(
      'Голос не засчитан',
      'От вашего имени уже голосовали в другой вкладке или на другом устройстве.',
    );
  }

  const stop = withCleanups((onStop) => {
    isMaster = watchMasters(api, onStop, () => refresh());
    listen(api, onStop, 'chat:message', () => refresh());
    listen(api, onStop, 'chat:message-updated', ({ id }) => refresh(id));
    listen(api, onStop, 'chat:message-deleted', () => refresh());
    listen(api, onStop, 'chat:cleared', refresh);
    onStop(() => clearTimeout(resultTimer));
    onStop(api.socket.on('poll:vote', takeVote));
    onStop(api.socket.on('poll:refused', takeRefusal));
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
    isCollapsed,
    isMine,
    vote(option: number): void {
      const poll = current.value;
      if (!poll || poll.counts || isMine(poll)) return;
      myVote.value = option;
      tabMemory.save(voteKey(poll.id), String(option));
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
    expand,
    stop,
  };
}

export type PollRoom = ReturnType<typeof createPollRoom>;
