import { createHealthProbe } from './shared/healthProbe';
import type { ModuleApi } from './shared/vttg';

/** Узнаёт, кто на открытой сцене выбыл, а кто нет: у выбывших кончилось здоровье. */
export function createDefeatedTracker(api: ModuleApi, displayId: string) {
  const { readings, HealthProbe } = createHealthProbe(({ entity, resources }) => {
    const health = resources?.find((resource) => resource.health);
    const isKnown = !!health && health.max > 0;
    return { entityId: entity?.id, isKnown, isDefeated: isKnown && health.current <= 0 };
  });

  api.canvas.registerTokenDisplay({ id: displayId, component: HealthProbe, placement: 'append' });

  return {
    isDefeated: (entityId: string) =>
      [...readings.values()].some((it) => it.entityId === entityId && it.isDefeated),
    /** Здоровье видно, и оно есть. `false` — выбыл или токена на сцене нет. */
    isStanding(entityId: string): boolean {
      const own = [...readings.values()].filter((it) => it.entityId === entityId && it.isKnown);
      return own.length > 0 && own.every((it) => !it.isDefeated);
    },
    stop: () => api.canvas.unregisterTokenDisplay(displayId),
  };
}
