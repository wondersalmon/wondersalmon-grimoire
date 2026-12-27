import type { ChatMessage, ModuleApi } from '../shared/vttg';
import { type Question, readQuestion } from './question';

const DATA_KEY = 'poll';
const ICON = 'tabler:chart-bar';

/** Голосование — сообщение чата, итог — дополнение к нему. */
export interface Poll extends Question {
  /** Он же id сообщения. */
  id: string;
  /** Мастер, который его начал: он считает голоса. */
  authorId: string;
  startedAt: number;
  /** Сколько голосов у каждого варианта. `null` — ещё идёт. */
  counts: number[] | null;
}

const resultKind = (moduleId: string) => `${moduleId}:poll-result`;

const toCount = (value: unknown): number =>
  Number.isInteger(value) && (value as number) > 0 ? (value as number) : 0;

/** Дополнить сообщение может только его автор, поэтому итог игрок не подделает. */
function readCounts({ followUps }: ChatMessage, moduleId: string, length: number): number[] | null {
  const payload = followUps?.find(({ kind }) => kind === resultKind(moduleId))?.payload;
  if (payload === undefined) return null;
  try {
    const counts: unknown = JSON.parse(payload);
    if (Array.isArray(counts)) return Array.from({ length }, (_, index) => toCount(counts[index]));
  } catch {
    // Итог испорчен, но голосование всё равно окончено.
  }
  return Array.from({ length }, () => 0);
}

export function readPoll(message: ChatMessage, moduleId: string): Poll | null {
  const question = readQuestion(message.moduleData?.[moduleId]?.[DATA_KEY]);
  if (!question || !message.authorId) return null;
  const { text, options } = question;
  const counts = readCounts(message, moduleId, options.length);
  const { id, authorId, timestamp: startedAt = 0 } = message;
  return { id, authorId, startedAt, text, options, counts };
}

/** `false` — сообщение не ушло. */
export function sendPoll(api: ModuleApi, { text, options }: Question): boolean {
  const messageId = api.chat.sendMessage(
    `${text} ${options.join(' / ')}`,
    'text',
    undefined,
    undefined,
    {
      speakerEntityId: null,
      moduleData: { [api.moduleId]: { [DATA_KEY]: { text, options } } },
      blocks: [{ icon: ICON, title: text, rows: options.map((name) => ({ name })) }],
    },
  );
  return messageId !== null;
}

/** Итог видят те же, кто видел вопрос. `false` — дописать не вышло. */
export function sendResult(api: ModuleApi, { id, options }: Poll, counts: number[]): boolean {
  const most = Math.max(...counts);
  const rows = options.map((name, index) => ({
    name,
    value: String(counts[index]),
    ...(most > 0 && counts[index] === most && { accent: 'success' as const }),
  }));
  const text = rows.map(({ name, value }) => `${name}: ${value}`).join(', ');
  return api.chat.appendToMessage(id, `Итог голосования. ${text}`, 'text', undefined, {
    kind: resultKind(api.moduleId),
    payload: JSON.stringify(counts),
    blocks: [{ icon: ICON, title: 'Итог голосования', rows }],
  });
}
