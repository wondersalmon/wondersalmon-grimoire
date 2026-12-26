import { runFeatures } from './shared/featureRunner';
import { listFeatures, sections } from './sections';
import { showSettings } from './settings';

VTTModules.register('wondersalmon-grimoire', (api) => {
  runFeatures(
    api,
    sections.map((section) => ({ key: section.key, features: listFeatures(section) })),
  );
  api.onDispose(showSettings(api, sections));
  const count = sections.flatMap(listFeatures).length;
  console.info(`[${api.moduleId}] Модуль загружен, функций: ${count}`);
});
