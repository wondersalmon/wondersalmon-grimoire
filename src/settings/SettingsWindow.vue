<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue';

import { forgetMasters } from '../shared/masters';
import { attempt } from '../shared/report';
import type { ModuleApi } from '../shared/vttg';
import { type Group, listEntries, type Section } from '../sections';
import FeatureRow from './FeatureRow.vue';
import SwitchInput from './SwitchInput.vue';
import { useSettingValues } from './values';

const props = defineProps<{
  api: ModuleApi;
  sections: readonly Section[];
  /** Функция, на настройках которой окно открывается. */
  featureKey?: string;
}>();

const { values, save } = useSettingValues(props.api, props.sections);
const definitions = new Map(props.api.settings.list().map((it) => [it.key, it]));

const hasFeature = (it: Section) =>
  listEntries(it).some(({ feature }) => feature.key === props.featureKey);
const openKey = ref((props.sections.find(hasFeature) ?? props.sections[0]!).key);
const section = computed(() => props.sections.find(({ key }) => key === openKey.value)!);
const isOff = ({ key }: Group) => values[key] === false;
const nameOf = (key: string) => definitions.get(key)?.label ?? key;

function countEnabled({ entries }: Group): string {
  return `${entries.filter(({ feature }) => values[feature.key] === true).length} из ${entries.length}`;
}

const isForgetting = ref(false);

async function forget(): Promise<void> {
  isForgetting.value = true;
  const title = 'Прежние мастера не забыты';
  const isDone = await attempt(props.api, title, () => forgetMasters(props.api));
  isForgetting.value = false;
  if (isDone) {
    props.api.notifications.success(
      'Прежние мастера забыты',
      'Действующие вернутся в список сами, когда будут в мире.',
    );
  }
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
      </button>
    </div>

    <div
      id="qol-settings-panel"
      :key="section.key"
      role="tabpanel"
      :aria-labelledby="`qol-tab-${section.key}`"
    >
      <section
        v-for="group in section.groups"
        :key="group.key"
        class="qol-group"
        :class="{ 'qol-group--off': isOff(group) }"
      >
        <!-- Не `label`: щелчок по заголовку выключил бы весь подраздел у всех. -->
        <div class="qol-group__head">
          <h3 class="qol-group__title">{{ group.title }}</h3>
          <small v-if="isOff(group)">
            {{ group.entries.map(({ feature }) => nameOf(feature.key)).join(', ') }}
          </small>
          <small v-else>{{ countEnabled(group) }}</small>
          <SwitchInput
            :label="`Подраздел «${group.title}»`"
            :value="!isOff(group)"
            :save="(value) => save(group.key, value)"
          />
        </div>
        <template v-if="!isOff(group)">
          <FeatureRow
            v-for="entry in group.entries"
            :key="entry.feature.key"
            :entry="entry"
            :definitions="definitions"
            :values="values"
            :save="save"
            :is-target="entry.feature.key === featureKey"
          />
        </template>
      </section>
    </div>

    <footer class="qol-settings__masters">
      <small>
        Если мастера сделали игроком, модуль ещё верит его титрам и голосованиям. Действующие
        мастера вернутся в список сами, когда зайдут в мир.
      </small>
      <button type="button" :disabled="isForgetting" @click="forget">
        Забыть прежних мастеров
      </button>
    </footer>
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

.qol-group__head {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: 0 10px;
  align-items: center;
  margin: 18px 0 8px;
  /* Переключатель стоит ровно над переключателями функций. */
  padding-right: 15px;
}

.qol-group .qol-group__title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--qol-accent-text);
}

.qol-group small {
  font-size: 12px;
  font-weight: 400;
  color: var(--ui-text-muted, #a1a1aa);
}

/* Выключенный подраздел — одна строка с названиями функций. */
.qol-group--off .qol-group__head {
  grid-template-columns: minmax(0, 1fr) auto;
  padding: 10px 14px;
  margin: 12px 0 0;
  border: 1px solid var(--ui-border, #3f3f46);
  border-radius: 9px;
}

.qol-group--off .qol-group__title {
  color: var(--ui-text-muted, #a1a1aa);
}

.qol-group--off small {
  grid-row: 2;
}

.qol-group--off .qol-switch {
  grid-row: 1 / 3;
  grid-column: 2;
}

.qol-settings__masters {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 14px;
  align-items: center;
  padding-top: 14px;
  margin-top: 18px;
  border-top: 1px solid var(--ui-border, #3f3f46);
}

.qol-settings__masters small {
  flex: 1 1 240px;
  font-size: 12px;
  color: var(--ui-text-muted, #a1a1aa);
}

.qol-settings__masters button {
  min-height: 34px;
  padding: 0 12px;
  font: inherit;
  color: var(--ui-text, #e5e7eb);
  cursor: pointer;
  background: none;
  border: 1px solid var(--ui-border, #3f3f46);
  border-radius: 7px;
}

.qol-settings__masters button:hover {
  color: var(--ui-text-highlighted, #fff);
  border-color: var(--qol-accent);
}

.qol-settings__masters button:disabled {
  cursor: default;
  opacity: 0.6;
}

.qol-settings :is(button, input, select):focus-visible {
  outline: 2px solid var(--ui-primary, #3b82f6);
  outline-offset: 1px;
}

@container (width < 380px) {
  .qol-settings__tabs button {
    padding: 0 8px;
  }
}
</style>
