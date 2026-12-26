<script setup lang="ts">
defineProps<{ label: string; onPress: () => void }>();
</script>

<template>
  <button type="button" class="qol-settings-button" @click="onPress">
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M19 4v16H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h12ZM19 16H7a2 2 0 0 0-2 2M9 8h6" />
    </svg>
    {{ label }}
  </button>
</template>

<style>
/* Повторяет вид соседних кнопок панели «Настройки». */
.qol-settings-button {
  display: flex;
  gap: 6px;
  align-items: center;
  justify-content: center;
  width: 100%;
  padding: 6px 12px;
  font: inherit;
  font-size: 14px;
  font-weight: 500;
  color: var(--ui-text, #e5e7eb);
  cursor: pointer;
  background-color: color-mix(in srgb, var(--ui-bg-elevated, #27272a) 50%, transparent);
  border: 0;
  border-radius: 6px;
}

.qol-settings-button:hover {
  background-color: var(--ui-bg-elevated, #27272a);
}

.qol-settings-button:focus-visible {
  outline: 2px solid var(--ui-primary, #3b82f6);
  outline-offset: 1px;
}

.qol-settings-button svg {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentcolor;
  stroke-width: 2;
  stroke-linecap: round;
}
</style>
