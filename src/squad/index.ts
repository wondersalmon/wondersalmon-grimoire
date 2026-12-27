import type { Feature } from '../shared/featureRunner';
import { withCleanups } from '../shared/scope';
import { findCreature } from '../shared/worldStore';
import { createAiming } from './aiming';
import { createPlacing } from './placing';

const MENU_ITEM = 'squad';

/**
 * Пункт «Поставить отряд» в меню существа: копии встают врассыпную там, где щёлкнули.
 * У каждой свой номер, свои хиты и своя инициатива.
 */
export const squad: Feature = {
  key: 'squad',
  start: (api) =>
    withCleanups((onStop) => {
      if (!api.scene.isGM()) return;

      const startAiming = createAiming(api, onStop, createPlacing(api, onStop));
      api.contextMenu.register({
        id: MENU_ITEM,
        target: 'creature',
        label: 'Поставить отряд',
        icon: 'tabler:circles',
        gmOnly: true,
        onSelect: ({ entityId }) => startAiming(findCreature(entityId)),
      });
      onStop(() => api.contextMenu.unregister(MENU_ITEM));
    }),
};
