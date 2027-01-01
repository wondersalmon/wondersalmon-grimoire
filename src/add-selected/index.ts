import { addToCombat, ensureCombat } from '../shared/combat';
import type { Feature } from '../shared/featureRunner';
import { reportFailure } from '../shared/report';
import { withCleanups } from '../shared/scope';
import { trackSelection } from '../shared/selection';
import type { SceneToken } from '../shared/vttg';

const KEY = 'b';
const MENU_ITEM = 'add-to-combat';

/** Клавиша B и пункт меню токена: добавляют в бой, а если его нет, сначала начинают. */
export const addSelected: Feature = {
  key: 'add-selected',
  start: (api) =>
    withCleanups((onStop) => {
      if (!api.scene.isGM()) return;

      const selection = trackSelection(api);
      onStop(selection.stop);
      const stopping = new AbortController();
      onStop(() => stopping.abort());
      const { signal } = stopping;
      /** Кого ещё добавить. Пока сервер отвечает, новые нажатия только пополняют список. */
      const queued = new Set<string>();
      let isBusy = false;

      /** Кого из них ещё нет в бою. У одного актёра может быть несколько токенов. */
      function findNewcomers(entityIds: readonly string[]): string[] {
        const present = new Set(api.combat.getEncounter()?.entries.map(({ actorId }) => actorId));
        return [...new Set(entityIds)].filter((id) => !present.has(id));
      }

      async function add(entityIds: readonly string[]): Promise<void> {
        const newcomers = findNewcomers(entityIds);
        if (newcomers.length === 0) {
          api.notifications.info('Все они уже в бою');
          return;
        }
        const { length: count } = await addToCombat(api, newcomers, signal);
        if (signal.aborted) return;
        if (count === newcomers.length) {
          api.notifications.success('Добавлено в бой', `Участников: ${count}`);
        } else {
          api.notifications.warning(
            'Не все попали в бой',
            `Сервер подтвердил ${count} из ${newcomers.length}. Проверьте трекер инициативы`,
          );
        }
      }

      /** Начинает бой, если его нет, и добавляет всех, кого успели выбрать. */
      async function addQueued(): Promise<void> {
        if (isBusy) return;
        isBusy = true;
        try {
          const isStarted = await ensureCombat(api, signal);
          if (signal.aborted) return;
          if (!isStarted) {
            api.notifications.error('Бой не начался', 'Сервер не ответил. Попробуйте ещё раз');
            return;
          }
          while (queued.size > 0 && !signal.aborted) {
            const entityIds = [...queued];
            queued.clear();
            await add(entityIds);
          }
        } catch (error) {
          reportFailure(api, 'Не удалось добавить в бой', error);
        } finally {
          queued.clear();
          isBusy = false;
        }
      }

      const listEntities = (tokens: readonly SceneToken[]): string[] =>
        tokens.flatMap(({ actorId }) => actorId ?? []);

      function addOrStart(tokens: readonly SceneToken[]): void {
        if (tokens.length === 0) {
          api.notifications.info('Сначала выделите токены');
          return;
        }
        const entityIds = listEntities(tokens);
        if (entityIds.length === 0) {
          api.notifications.info(
            'Некого добавить в бой',
            'У этих токенов нет персонажа или существа',
          );
          return;
        }
        const skipped = tokens.length - entityIds.length;
        if (skipped > 0) {
          api.notifications.info(
            'Не всех можно добавить в бой',
            `Токенов без персонажа или существа: ${skipped}`,
          );
        }
        entityIds.forEach((id) => queued.add(id));
        void addQueued();
      }

      /** Меню знает только токен под мышью. Токен вне выделения добавляем один. */
      function listClicked(tokenId: string): SceneToken[] {
        const selected = selection.getTokens();
        if (selected.some(({ id }) => id === tokenId)) return selected;
        const tokens = api.scene.getCurrentScene()?.tokens ?? [];
        return tokens.filter(({ id }) => id === tokenId);
      }

      api.keybindings.register({
        key: KEY,
        label: 'Добавить выделенные токены в бой',
        handler: () => addOrStart(selection.getTokens()),
      });
      onStop(() => api.keybindings.unregister(KEY));

      api.contextMenu.register({
        id: MENU_ITEM,
        target: 'token',
        group: 'Мастер',
        label: 'Добавить в бой',
        icon: 'tabler:swords',
        gmOnly: true,
        isVisible: ({ tokenId }) => findNewcomers(listEntities(listClicked(tokenId))).length > 0,
        onSelect: ({ tokenId }) => addOrStart(listClicked(tokenId)),
      });
      onStop(() => api.contextMenu.unregister(MENU_ITEM));
    }),
};
