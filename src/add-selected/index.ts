import type { Feature } from '../shared/featureRunner';
import { reportFailure } from '../shared/report';
import { withCleanups } from '../shared/scope';
import { trackSelection } from '../shared/selection';
import type { SceneToken } from '../shared/vttg';

const KEY = 'b';
const MENU_ITEM = 'add-to-combat';
/** Сколько ждать, пока сервер начнёт бой. */
const START_TIMEOUT = 5000;

/** Клавиша B и пункт меню токена: добавляют в бой, а если его нет, сначала начинают. */
export const addSelected: Feature = {
  key: 'add-selected',
  start: (api) =>
    withCleanups((onStop) => {
      if (!api.scene.isGM()) return;

      const selection = trackSelection(api);
      onStop(selection.stop);
      /** Кого добавить, когда начнётся бой. */
      let waiting: { entityIds: string[]; until: number } | null = null;

      /** Кого из них ещё нет в бою. У одного актёра может быть несколько токенов. */
      function findNewcomers(entityIds: readonly string[]): string[] {
        const present = new Set(api.combat.getEncounter()?.entries.map(({ actorId }) => actorId));
        return [...new Set(entityIds)].filter((id) => !present.has(id));
      }

      function add(entityIds: readonly string[]): void {
        const newcomers = findNewcomers(entityIds);
        if (newcomers.length === 0) {
          api.notifications.info('Все они уже в бою');
          return;
        }
        api.combat.add(newcomers);
        api.notifications.success('Добавлено в бой', `Участников: ${newcomers.length}`);
      }

      function attempt(action: () => void): void {
        try {
          action();
        } catch (error) {
          reportFailure(api, 'Не удалось добавить в бой', error);
        }
      }

      const listEntities = (tokens: readonly SceneToken[]): string[] =>
        tokens.flatMap(({ actorId }) => actorId ?? []);

      const addOrStart = (entityIds: string[]) =>
        attempt(() => {
          if (entityIds.length === 0) {
            api.notifications.info('Сначала выделите токены');
          } else if (api.combat.getEncounter()?.isActive) {
            add(entityIds);
          } else {
            waiting = { entityIds, until: Date.now() + START_TIMEOUT };
            api.combat.start();
          }
        });

      /** Меню знает только токен под мышью. Токен вне выделения добавляем один. */
      function listClicked(tokenId: string): string[] {
        const selected = selection.getTokens();
        if (selected.some(({ id }) => id === tokenId)) return listEntities(selected);
        const tokens = api.scene.getCurrentScene()?.tokens ?? [];
        return listEntities(tokens.filter(({ id }) => id === tokenId));
      }

      const startHook = api.hooks.on('combat:started', () => {
        const queued = waiting;
        waiting = null;
        if (queued && Date.now() <= queued.until) attempt(() => add(queued.entityIds));
      });
      onStop(() => api.hooks.off(startHook));

      api.keybindings.register({
        key: KEY,
        label: 'Добавить выделенные токены в бой',
        handler: () => addOrStart(listEntities(selection.getTokens())),
      });
      onStop(() => api.keybindings.unregister(KEY));

      api.contextMenu.register({
        id: MENU_ITEM,
        target: 'token',
        group: 'Мастер',
        label: 'Добавить в бой',
        icon: 'tabler:swords',
        gmOnly: true,
        isVisible: ({ tokenId }) => findNewcomers(listClicked(tokenId)).length > 0,
        onSelect: ({ tokenId }) => addOrStart(listClicked(tokenId)),
      });
      onStop(() => api.contextMenu.unregister(MENU_ITEM));
    }),
};
