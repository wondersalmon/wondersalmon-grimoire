<script setup lang="ts">
import type { SystemLanguage } from '../shared/vttg';

defineProps<{
  /** Языки того, за кого говорят. */
  languages: readonly SystemLanguage[];
  /** Почему выбирать не из чего. */
  hint: string | null;
  selectedId: string | null;
  /** Поле ввода заблокировано запретами. */
  isDisabled?: boolean;
  onOpen: () => void;
  onPick: (languageId: string | null) => void;
}>();
</script>

<template>
  <select
    v-if="languages.length > 0 || hint"
    class="tongues-picker"
    :class="{ 'tongues-picker--active': selectedId }"
    :value="selectedId ?? ''"
    :disabled="isDisabled"
    :title="hint ?? 'На каком языке говорить'"
    aria-label="На каком языке говорить"
    @pointerdown="onOpen"
    @change="onPick(($event.target as HTMLSelectElement).value || null)"
  >
    <option value="">Обычная речь</option>
    <option v-for="{ id, label } in languages" :key="id" :value="id">{{ label }}</option>
    <option v-if="hint" disabled>{{ hint }}</option>
  </select>
</template>

<style>
.tongues-picker {
  max-width: 110px;
  height: 26px;
  padding: 0 4px;
  overflow: hidden;
  font-size: 12px;
  color: var(--ui-text-muted, #a1a1aa);
  text-overflow: ellipsis;
  cursor: pointer;
  background-color: var(--ui-bg, #18181b);
  border: 1px solid var(--ui-border, #3f3f46);
  border-radius: 6px;
}

.tongues-picker--active {
  color: var(--ui-text, #e5e7eb);
  border-color: var(--ui-primary, #3b82f6);
}

.tongues-picker:focus-visible {
  outline: 2px solid var(--ui-primary, #3b82f6);
  outline-offset: 1px;
}

.tongues-picker:disabled {
  cursor: default;
  opacity: 0.4;
}
</style>
