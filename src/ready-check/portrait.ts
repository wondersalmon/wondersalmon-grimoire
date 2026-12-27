import type { ModuleApi } from '../shared/vttg';

const MAX_LENGTH = 300;

/** Картинка персонажа, которым управляет участник. Только файл мира: адрес в лист вписывает он сам. */
export function findPortrait(api: ModuleApi, userId: string): string | undefined {
  const actors = api.scene.getAllActors();
  const own = actors.filter(({ ownerIds }) => ownerIds?.includes(userId));
  return own.map(({ avatar }) => avatar).find(isWorldFile);
}

/** Файлы мира лежат от корня сайта, а в данных записаны без первой косой черты. */
export const toImageUrl = (path: string): string =>
  /^(?:[a-z]+:|\/)/i.test(path) ? path : `/${path}`;

/** Любой адрес: важно лишь, останется ли на нём путь. */
const HOME = 'https://world.invalid';

function staysHome(path: string): boolean {
  try {
    return new URL(toImageUrl(path), HOME).origin === HOME;
  } catch {
    return false;
  }
}

/**
 * Картинка этого мира, а не чужой адрес и не действие самого стола. Путь задаёт любой
 * участник, и картинка с постороннего сайта выдала бы ему адреса остальных. Табуляцию и перевод
 * строки браузер из адреса выбрасывает, поэтому одного вида строки мало: смотрим,
 * куда он приведёт.
 */
export const isWorldFile = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length <= MAX_LENGTH &&
  /^\/?[^/\\:?#\p{Cc}][^\\:?#\p{Cc}]*\.(?:avif|bmp|gif|jpe?g|png|svg|webp)$/iu.test(value) &&
  staysHome(value);
