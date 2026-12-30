import type { SceneToken } from './vttg';

/** Везёт ли VTTG токен на ком-то из `carrierIds`, сразу или через другие токены. */
export function isCarriedBy(
  token: SceneToken,
  carrierIds: ReadonlySet<string>,
  tokens: readonly SceneToken[],
): boolean {
  const seen = new Set<string>();
  let current: SceneToken | undefined = token;
  while (current?.carriedBy && !seen.has(current.id)) {
    seen.add(current.id);
    const tokenId: string = current.carriedBy.tokenId;
    if (carrierIds.has(tokenId)) return true;
    current = tokens.find(({ id }) => id === tokenId);
  }
  return false;
}
