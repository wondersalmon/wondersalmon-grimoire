import { computed, reactive } from 'vue';

import type {
  ModuleApi,
  TokenDecorationContext,
  TokenDisplayProps,
  TokenTarget,
} from '../shared/vttg';
import { createHealthProbe } from '../shared/healthProbe';

export const BOSS_KEY = 'boss';
export const NAME_LIMIT = 60;

/** Показания здоровья, которые VTTG отдаёт виду токена. */
type Reading = Pick<TokenDisplayProps, 'mode' | 'stateLabel'> & {
  entityName: string;
  resource: {
    current: number;
    max: number;
    temp: number;
    color?: string;
    /** Название ресурса, если система не назвала его здоровьем. `null` — это здоровье. */
    otherName: string | null;
  } | null;
  /** Игрокам мастер мог разрешить только полосу или слово. */
  canSeeNumbers: boolean;
};

/** Отметка на токене. Её видят все участники. */
export interface BossMark {
  /** Имя, которое мастер открыл игрокам. Пустое — не открывал. */
  name: string;
  /** Когда отметили, мс. По нему боссы стоят в одном порядке у всех. */
  since: number;
}

export interface Boss extends BossMark {
  target: TokenTarget;
  reading: Reading | null;
}

export function readBossMark(value: unknown): BossMark | null {
  if (typeof value !== 'object' || value === null) return null;
  const { name, since } = value as { name?: unknown; since?: unknown };
  return {
    name: typeof name === 'string' ? name.slice(0, NAME_LIMIT) : '',
    since: typeof since === 'number' ? since : 0,
  };
}

/**
 * Собирает боссов открытой сцены из двух источников. Отметку приносит украшение
 * токена: VTTG обновляет его при правке данных модуля. Здоровье приносит вид
 * токена: другого способа узнать его в любой игровой системе у модуля нет.
 */
export function createBossTracker(api: ModuleApi) {
  /** Чьё украшение сейчас отвечает за токен: новое VTTG может создать раньше, чем уберёт старое. */
  const contexts = new Map<string, TokenDecorationContext>();
  const marks = reactive(new Map<string, BossMark & { target: TokenTarget }>());
  const { readings, HealthProbe } = createHealthProbe<Reading>((props) => {
    // Главным система может считать и не здоровье.
    const resource = props.resources?.find(({ health }) => health) ?? props.primaryResource;
    return {
      entityName: props.entity?.name ?? '',
      mode: props.mode,
      stateLabel: props.stateLabel,
      canSeeNumbers: props.isGM || props.canControl,
      resource: resource && {
        current: resource.current,
        max: resource.max,
        temp: resource.temp ?? 0,
        color: props.color ?? resource.color,
        otherName: resource.health ? null : resource.label || 'Главный ресурс',
      },
    };
  });

  function syncMark({ sceneId, tokenId }: TokenDecorationContext): void {
    const target: TokenTarget = { kind: 'token', id: tokenId, sceneId };
    const mark = readBossMark(api.moduleData.get(target, BOSS_KEY));
    const known = marks.get(tokenId);

    if (!mark) marks.delete(tokenId);
    else if (
      known?.name !== mark.name ||
      known.since !== mark.since ||
      known.target.sceneId !== sceneId
    ) {
      marks.set(tokenId, { ...mark, target });
    }
  }

  const bosses = computed<Boss[]>(() => {
    // Когда сцену закрыли, не открыв другую, VTTG не убирает украшения её токенов.
    const sceneId = api.scene.getCurrentScene()?.id;
    return [...marks.values()]
      .filter(({ target }) => target.sceneId === sceneId)
      .sort((a, b) => a.since - b.since || (a.target.id < b.target.id ? -1 : 1))
      .map((mark) => ({ ...mark, reading: readings.get(mark.target.id) ?? null }));
  });

  return {
    bosses,
    HealthProbe,
    syncMark,
    /** Украшение создано. */
    remember(context: TokenDecorationContext): void {
      contexts.set(context.tokenId, context);
      syncMark(context);
    },
    /** Украшение убрано. */
    forget(context: TokenDecorationContext): void {
      if (contexts.get(context.tokenId) !== context) return;
      contexts.delete(context.tokenId);
      marks.delete(context.tokenId);
    },
  };
}
