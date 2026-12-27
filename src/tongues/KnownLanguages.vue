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
  <form class="qol-tongues-known" @submit.prevent="onSave([...checked])">
    <label v-for="{ id, label } in languages" :key="id">
      <input v-model="checked" type="checkbox" :value="id" />
      {{ label }}
    </label>
    <button type="submit" class="qol-button qol-button--main">Сохранить</button>
  </form>
</template>

<style>
.qol-tongues-known {
  display: grid;
  gap: 8px;
}

.qol-tongues-known label {
  display: flex;
  gap: 8px;
  align-items: center;
  cursor: pointer;
}
</style>
