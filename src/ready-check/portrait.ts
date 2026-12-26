import type { ModuleApi } from '../shared/vttg';

const MAX_LENGTH = 300;

/** Картинка персонажа, которым управляет участник. */
export function findPortrait(api: ModuleApi, userId: string): string | undefined {
  const actors = api.scene.getAllActors();
  return actors.find((it) => it.avatar && it.ownerIds?.includes(userId))?.avatar ?? undefined;
}

/**
 * Файл этого мира, а не чужой адрес. Путь приходит сокетом от любого участника, и
 * картинка с постороннего сайта выдала бы ему адреса остальных.
 */
export const isWorldFile = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= MAX_LENGTH && /^\/?[^/\\:][^\\:]*$/.test(value);

/** Файлы мира лежат от корня сайта, а в данных записаны без первой косой черты. */
export const toImageUrl = (path: string): string =>
  /^(?:[a-z]+:|\/)/i.test(path) ? path : `/${path}`;
