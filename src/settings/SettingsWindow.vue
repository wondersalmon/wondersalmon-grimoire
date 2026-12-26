<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue';

import type { ModuleApi } from '../shared/vttg';
import { listEntries, type Section } from '../sections';
import FeatureRow from './FeatureRow.vue';
import SwitchInput from './SwitchInput.vue';
import { useSettingValues } from './values';

const props = defineProps<{
  api: ModuleApi;
  sections: readonly Section[];
  /** Функция, на настройках которой окно открывается. */
  featureKey?: string;
}>();

const { values, save } = useSettingValues(props.api);
const definitions = new Map(props.api.settings.list().map((it) => [it.key, it]));

const hasFeature = (it: Section) =>
  listEntries(it).some(({ feature }) => feature.key === props.featureKey);
const openKey = ref((props.sections.find(hasFeature) ?? props.sections[0]!).key);
const section = computed(() => props.sections.find(({ key }) => key === openKey.value)!);
const isOff = ({ key }: Section) => values[key] === false;

function countEnabled(it: Section): string {
  if (isOff(it)) return 'выключен';
  const entries = listEntries(it);
  return `${entries.filter(({ feature }) => values[feature.key] === true).length} из ${entries.length}`;
}

const tabs = useTemplateRef<HTMLButtonElement[]>('tabs');

/** Стрелками по вкладкам, как в родных окнах. */
async function step(direction: 1 | -1): Promise<void> {
  const { sections } = props;
  const index = sections.findIndex(({ key }) => key === openKey.value);
  openKey.value = sections[(index + direction + sections.length) % sections.length]!.key;
  await nextTick();
  tabs.value?.find((tab) => tab.getAttribute('aria-selected') === 'true')?.focus();
}
</script>

<template>
  <div class="qol-settings">
    <div class="qol-settings__tabs" role="tablist" aria-label="Разделы">
      <button
        v-for="it in sections"
        :id="`qol-tab-${it.key}`"
        :key="it.key"
        ref="tabs"
        type="button"
        role="tab"
        :aria-selected="it.key === openKey"
        :tabindex="it.key === openKey ? 0 : -1"
        aria-controls="qol-settings-panel"
        @click="openKey = it.key"
        @keydown.right.prevent="step(1)"
        @keydown.left.prevent="step(-1)"
      >
        {{ it.title }}
        <small>{{ countEnabled(it) }}</small>
      </button>
    </div>

    <div
      id="qol-settings-panel"
      :key="section.key"
      role="tabpanel"
      :aria-labelledby="`qol-tab-${section.key}`"
      :class="{ 'qol-settings--off': isOff(section) }"
    >
      <div class="qol-settings__about">
        <span>{{ section.about }}</span>
        <label>
          Весь раздел
          <SwitchInput
            :label="`Весь раздел: «${section.title}»`"
            :value="!isOff(section)"
            :save="(value) => save(section.key, value)"
          />
        </label>
      </div>

      <section v-for="group in section.groups" :key="group.title">
        <h3>{{ group.title }}</h3>
        <FeatureRow
          v-for="entry in group.entries"
          :key="entry.feature.key"
          :entry="entry"
          :definitions="definitions"
          :values="values"
          :save="save"
          :is-disabled="isOff(section)"
          :is-target="entry.feature.key === featureKey"
        />
      </section>
    </div>
  </div>
</template>

<style>
/* Ширину окна модуль не выбирает, у VTTG она около 400 пикселей. */
.qol-settings {
  container-type: inline-size;
  width: min(620px, calc(100vw - 64px));
  max-width: 100%;
  font-size: 14px;
  line-height: 1.45;
  color: var(--ui-text, #e5e7eb);
}

.qol-settings__tabs {
  display: flex;
  gap: 4px;
  border-bottom: 1px solid var(--ui-border, #3f3f46);
}

.qol-settings__tabs button {
  min-height: 42px;
  padding: 0 12px;
  font: inherit;
  color: var(--ui-text-muted, #a1a1aa);
  cursor: pointer;
  background: none;
  border: 0;
  border-bottom: 2px solid transparent;
}

.qol-settings__tabs button[aria-selected='true'] {
  font-weight: 600;
  color: var(--ui-text-highlighted, #fff);
  border-color: var(--qol-accent);
}

.qol-settings__tabs small {
  margin-left: 5px;
  font-size: 12px;
  font-weight: 400;
  color: var(--ui-text-muted, #a1a1aa);
}

.qol-settings__about {
  display: flex;
  gap: 16px;
  align-items: center;
  justify-content: space-between;
  /* Переключатель стоит ровно над переключателями функций. */
  padding: 12px 15px 0 0;
  color: var(--ui-text-muted, #a1a1aa);
}

.qol-settings__about label {
  display: flex;
  gap: 10px;
  align-items: center;
  color: var(--ui-text, #e5e7eb);
  white-space: nowrap;
  cursor: pointer;
}

.qol-settings h3 {
  margin: 18px 0 8px;
  font-size: 14px;
  font-weight: 600;
  color: var(--qol-accent);
}

.qol-settings :is(button, input, select):focus-visible {
  outline: 2px solid var(--ui-primary, #3b82f6);
  outline-offset: 1px;
}

@container (width < 380px) {
  .qol-settings__tabs button {
    padding: 0 8px;
  }

  .qol-settings__tabs small {
    display: none;
  }
}
</style>
