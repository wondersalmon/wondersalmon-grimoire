import { isCarriedBy } from '../shared/carried';
import { trackSelection } from '../shared/selection';
import { trackTokens } from '../shared/tokenContexts';
import type { ModuleApi, SceneToken, TokenMenuContext } from '../shared/vttg';
import { confirmCarry, reportRefusals } from './outcome';

const ID = 'seat';

/**
 * Пункт игрока «Посадить сюда выделенных»: сажает его токены на его же токен. Права,
 * расстояние и паузу проверяет сервер, поэтому мастер для этого не нужен. В строй рядом
 * игрок не ставит: такие токены двигает клиент мастера, а игроку он верить не может.
 */
export function addSeatItem(api: ModuleApi, onStop: (cleanup: () => void) => void): void {
  const userId = api.scene.getLoggedUserId();
  if (!userId) return;
  const selection = trackSelection(api);
  onStop(selection.stop);
  const contexts = trackTokens(api, onStop, 'seat-owner');

  const isOwn = (tokenId: string): boolean =>
    contexts.get(tokenId)?.getEntity()?.ownerIds?.includes(userId) === true;

  function listPassengers({ sceneId, tokenId }: TokenMenuContext): SceneToken[] {
    const scene = api.scene.getCurrentScene();
    const carrier = scene?.tokens.find(({ id }) => id === tokenId);
    if (scene?.id !== sceneId || !carrier || !isOwn(tokenId)) return [];
    return selection
      .getTokens()
      .filter(
        (it) =>
          it.id !== tokenId &&
          isOwn(it.id) &&
          it.carriedBy?.tokenId !== tokenId &&
          !isCarriedBy(carrier, new Set([it.id]), scene.tokens),
      );
  }

  api.contextMenu.register({
    id: ID,
    target: 'token',
    label: 'Посадить сюда выделенных',
    icon: 'tabler:link',
    isVisible: (context) => listPassengers(context).length > 0,
    async onSelect(context) {
      const { sceneId, tokenId } = context;
      const results = await Promise.allSettled(
        listPassengers(context).map(async ({ id }) =>
          confirmCarry(api.tokens.attach(sceneId, id, tokenId)),
        ),
      );
      reportRefusals(api, 'Не удалось посадить', results);
    },
  });
  onStop(() => api.contextMenu.unregister(ID));
}
