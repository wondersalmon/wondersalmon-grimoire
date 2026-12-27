import { runFeatures } from './shared/featureRunner';
import { rememberSelection } from './shared/selection';
import { listGroups, sections } from './sections';
import { showSettings } from './settings';

VTTModules.register('wondersalmon-grimoire', (api) => {
  const groups = listGroups().map(({ key, entries }) => ({
    key,
    features: entries.map(({ feature }) => feature),
  }));
  // До функций: они берут выделение отсюда.
  api.onDispose(rememberSelection(api));
  runFeatures(api, groups);
  api.onDispose(showSettings(api, sections));
  const count = groups.flatMap(({ features }) => features).length;
  console.info(`[${api.moduleId}] Модуль загружен, функций: ${count}`);
});
