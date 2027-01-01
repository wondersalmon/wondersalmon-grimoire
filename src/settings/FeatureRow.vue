<script setup lang="ts">
import { computed, onMounted, ref, useTemplateRef } from 'vue';

import AppIcon from '../shared/AppIcon.vue';
import type { SettingDefinition, SettingValue } from '../shared/vttg';
import type { FeatureEntry } from '../sections';
import type { SettingValues } from '../shared/look';
import SwitchInput from './SwitchInput.vue';

const props = defineProps<{
  entry: FeatureEntry;
  definitions: ReadonlyMap<string, SettingDefinition>;
  values: SettingValues;
  save: (key: string, value: SettingValue) => Promise<boolean>;
  /** Ради этой функции открыли окно: показываем её сразу и раскрытой. */
  isTarget?: boolean;
}>();

const key = computed(() => props.entry.feature.key);
const name = computed(() => props.definitions.get(key.value)?.label ?? key.value);
/** Полные названия вроде «Титр: шрифт» нужны только плоскому списку VTTG. */
function shortLabel(label: string): string {
  const short = label.replace(/^[^:]+:\s*/, '');
  return short.charAt(0).toUpperCase() + short.slice(1);
}
const fields = computed(() =>
  (props.entry.fields ?? []).flatMap((field) => {
    const definition = props.definitions.get(field);
    return definition ? [{ ...definition, label: shortLabel(definition.label) }] : [];
  }),
);
/** «По умолчанию» возвращает только оформление: набранный мастером текст стёрся бы без отмены. */
const choices = computed(() => fields.value.filter(({ type }) => type === 'select'));
/** Вариант по умолчанию всегда первый. */
const defaultOf = ({ options }: SettingDefinition) => options?.[0]?.value ?? '';
const isChanged = computed(() =>
  choices.value.some((field) => (props.values[field.key] ?? '') !== defaultOf(field)),
);

const isHintOpen = ref(false);
const isLookOpen = ref(props.isTarget);
const row = useTemplateRef<HTMLElement>('row');
onMounted(() => {
  if (props.isTarget) row.value?.scrollIntoView({ block: 'start' });
});

async function change(field: SettingDefinition, event: Event): Promise<void> {
  const input = event.target as HTMLInputElement | HTMLSelectElement;
  if (!(await props.save(field.key, input.value.trim()))) {
    input.value = String(props.values[field.key] ?? '');
  }
}

/** Названия полей, которые не удалось сбросить. */
const unsaved = ref<string[]>([]);

async function reset(): Promise<void> {
  const failed: string[] = [];
  for (const field of choices.value) {
    const value = defaultOf(field);
    if ((props.values[field.key] ?? '') === value) continue;
    if (!(await props.save(field.key, value))) failed.push(field.label);
  }
  unsaved.value = failed;
}

/** Команды отдельно от остального текста: их нельзя разрывать переносом. */
const hintParts = computed(() => props.entry.hint.split(/(\/\p{L}+)/u));
</script>

<template>
  <div ref="row" class="qol-feature" :class="{ 'qol-feature--off': values[key] !== true }">
    <div class="qol-feature__row">
      <div class="qol-feature__name">
        {{ name }}
        <span v-for="call in entry.calls" :key="call" class="qol-feature__call">{{ call }}</span>
      </div>
      <div class="qol-feature__about">{{ entry.about }}</div>
      <div class="qol-feature__actions">
        <button
          v-if="fields.length > 0"
          type="button"
          :aria-expanded="isLookOpen"
          :aria-label="`Настроить: ${name}`"
          title="Настроить"
          @click="isLookOpen = !isLookOpen"
        >
          <AppIcon name="gear" />
        </button>
        <button
          type="button"
          :aria-expanded="isHintOpen"
          :aria-label="`Подробнее: ${name}`"
          title="Подробнее"
          @click="isHintOpen = !isHintOpen"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 11v5M12 8h.01" />
          </svg>
        </button>
        <SwitchInput
          :label="name"
          :value="values[key] === true"
          :save="(value) => save(key, value)"
        />
      </div>
    </div>

    <p v-if="isHintOpen" class="qol-feature__hint">
      <template v-for="(part, index) in hintParts" :key="index">
        <span v-if="index % 2" class="qol-feature__command">{{ part }}</span>
        <template v-else>{{ part }}</template>
      </template>
    </p>

    <div v-if="isLookOpen" class="qol-feature__look">
      <div v-if="entry.sample" class="qol-feature__sample">
        <component :is="entry.sample" :values="values" />
      </div>
      <div class="qol-feature__fields">
        <label v-for="field in fields" :key="field.key">
          {{ field.label }}
          <select
            v-if="field.type === 'select'"
            :value="values[field.key]"
            @change="change(field, $event)"
          >
            <option v-for="{ value, label } in field.options" :key="value" :value="value">
              {{ label }}
            </option>
          </select>
          <input v-else type="text" :value="values[field.key]" @change="change(field, $event)" />
          <small v-if="field.description">{{ field.description }}</small>
        </label>
        <button v-if="isChanged" type="button" class="qol-feature__reset" @click="reset">
          По умолчанию
        </button>
        <small v-if="isChanged && unsaved.length > 0" role="alert">
          Не сброшено: {{ unsaved.join(', ') }}
        </small>
      </div>
    </div>
  </div>
</template>

<style>
.qol-feature {
  background-color: color-mix(in srgb, var(--ui-bg-elevated, #27272a) 50%, transparent);
  border: 1px solid var(--ui-border, #3f3f46);
  border-top-width: 0;
}

.qol-settings .qol-group__head + .qol-feature {
  border-top-width: 1px;
  border-radius: 8px 8px 0 0;
}

.qol-feature:last-child {
  border-radius: 0 0 8px 8px;
}

.qol-settings .qol-group__head + .qol-feature:last-child {
  border-radius: 8px;
}

.qol-feature__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 2px 12px;
  align-items: center;
  padding: 10px 14px;
}

.qol-feature__name {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  align-items: center;
  font-weight: 600;
  color: var(--ui-text-highlighted, #fff);
}

.qol-feature__call {
  padding: 0 7px;
  font-size: 12px;
  font-weight: 400;
  line-height: 20px;
  color: var(--ui-text-muted, #a1a1aa);
  border: 1px solid var(--ui-border-accented, #52525b);
  border-radius: 6px;
}

.qol-feature__about {
  grid-column: 1;
  font-size: 13px;
  color: var(--ui-text-muted, #a1a1aa);
}

.qol-feature__actions {
  display: flex;
  grid-row: 1 / span 2;
  grid-column: 2;
  gap: 2px;
  align-items: center;
}

.qol-feature__actions button {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  padding: 0;
  color: var(--ui-text-muted, #a1a1aa);
  cursor: pointer;
  background: none;
  border: 0;
  border-radius: 8px;
}

.qol-feature__actions button:is(:hover, [aria-expanded='true']) {
  color: var(--ui-text-highlighted, #fff);
  background-color: var(--ui-bg-elevated, #27272a);
}

.qol-feature__actions svg {
  width: 19px;
  height: 19px;
  fill: none;
  stroke: currentcolor;
  stroke-width: 1.8;
  stroke-linecap: round;
}

.qol-feature__actions .qol-switch {
  margin-left: 8px;
}

/* Текст не гасим: про выключенную функцию как раз и читают, стоит ли её включить. */
.qol-feature--off .qol-feature__name {
  font-weight: 400;
  color: var(--ui-text, #e5e7eb);
}

.qol-feature--off .qol-feature__actions button {
  opacity: 0.6;
}

.qol-feature__hint {
  padding: 10px 12px;
  margin: 0 14px 12px;
  overflow-wrap: anywhere;
  background-color: var(--ui-bg-elevated, #27272a);
  border-radius: 8px;
}

.qol-feature__command {
  white-space: nowrap;
}

.qol-feature__look {
  display: grid;
  gap: 14px;
  padding-top: 12px;
  margin: 0 14px 14px;
  border-top: 1px solid var(--ui-border, #3f3f46);
}

.qol-feature__fields {
  display: grid;
  gap: 8px;
  align-content: start;
}

.qol-feature__fields label {
  display: grid;
  grid-template-columns: minmax(0, 8em) minmax(0, 1fr);
  gap: 4px 8px;
  align-items: center;
}

.qol-feature__fields small {
  grid-column: 2;
  font-size: 12px;
  color: var(--ui-text-muted, #a1a1aa);
}

.qol-feature__fields :is(input, select) {
  box-sizing: border-box;
  width: 100%;
  height: 34px;
  padding: 0 10px;
  font: inherit;
  color: var(--ui-text, #e5e7eb);
  background-color: var(--ui-bg, #18181b);
  border: 1px solid var(--ui-border-accented, #52525b);
  border-radius: 6px;
}

.qol-feature__reset {
  justify-self: start;
  min-height: 32px;
  padding: 0;
  font: inherit;
  font-size: 13px;
  color: var(--ui-text-muted, #a1a1aa);
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
  background: none;
  border: 0;
}

/* Цвет земли: на нём видно и светлое, и тёмное оформление. */
.qol-feature__sample {
  position: relative;
  display: grid;
  place-items: center;
  min-height: 150px;
  overflow: hidden;
  background: radial-gradient(circle at 30% 20%, #6b7257, #3a4034);
  border-radius: 8px;
}

/* Кнопка на самом образце. */
.qol-feature__play {
  position: absolute;
  bottom: 6px;
  left: 6px;
  padding: 4px 9px;
  font: inherit;
  font-size: 12px;
  color: #fff;
  cursor: pointer;
  background-color: rgb(0 0 0 / 60%);
  border: 0;
  border-radius: 6px;
}
</style>
