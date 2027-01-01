import { isRecord } from '../shared/guards';
import type { ModuleApi, TokenTarget } from '../shared/vttg';

export const DATA_KEY = 'attached';

export interface LinkIdentity {
  carrierId: string;
  revision?: string;
}

export interface Link extends LinkIdentity {
  dx: number;
  dy: number;
}

const isRevision = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{24}$/.test(value);

export function readApproval(value: unknown): LinkIdentity | null {
  // В старых мирах одобрение было строкой, а у связи не было ревизии.
  if (typeof value === 'string') return { carrierId: value };
  if (!isRecord(value) || typeof value.carrierId !== 'string' || !isRevision(value.revision))
    return null;
  return { carrierId: value.carrierId, revision: value.revision };
}

export const tokenTarget = (sceneId: string, id: string): TokenTarget => ({
  kind: 'token',
  id,
  sceneId,
});

export function readSavedLink(api: ModuleApi, target: TokenTarget): Link | null {
  const value = api.moduleData.get(target, DATA_KEY);
  if (!isRecord(value)) return null;
  const { carrierId, revision, dx, dy } = value;
  if (typeof carrierId !== 'string' || typeof dx !== 'number' || typeof dy !== 'number')
    return null;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  if (revision !== undefined && !isRevision(revision)) return null;
  return { carrierId, dx, dy, ...(revision && { revision }) };
}

export const newRevision = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

// Отмена относится только к одной связи, даже если на том же токене уже записана новая.
export const retirementKey = ({ revision }: LinkIdentity) =>
  `attached-retired-${revision ?? 'legacy'}`;
