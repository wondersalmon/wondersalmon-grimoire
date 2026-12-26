<script setup lang="ts">
import { ref } from 'vue';

import type { SystemLanguage } from '../shared/vttg';

const props = defineProps<{
  languages: readonly SystemLanguage[];
  knownIds: readonly string[];
  onSave: (languageIds: string[]) => void;
}>();

const checked = ref([...props.knownIds]);
</script>

<template>
  <form class="tongues-known" @submit.prevent="onSave(checked)">
    <label v-for="{ id, label } in languages" :key="id">
      <input v-model="checked" type="checkbox" :value="id" />
      {{ label }}
    </label>
    <button type="submit" class="tongues-known__save">Сохранить</button>
  </form>
</template>

<style>
.tongues-known {
  display: grid;
  gap: 8px;
}

.tongues-known label {
  display: flex;
  gap: 8px;
  align-items: center;
  cursor: pointer;
}

.tongues-known__save {
  justify-self: start;
  padding: 6px 14px;
  font: inherit;
  color: var(--ui-text, #e5e7eb);
  cursor: pointer;
  background-color: var(--ui-bg-elevated, #27272a);
  border: 1px solid var(--ui-border-accented, #52525b);
  border-radius: 6px;
}

.tongues-known__save:focus-visible {
  outline: 2px solid var(--ui-primary, #3b82f6);
  outline-offset: 1px;
}
</style>
