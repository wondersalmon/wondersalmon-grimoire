<script setup lang="ts">
const props = defineProps<{
  label: string;
  value: boolean;
  save: (value: boolean) => Promise<boolean>;
}>();

async function change(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  // Поле показывает то, что сохранено на самом деле.
  if (!(await props.save(input.checked))) input.checked = props.value;
}
</script>

<template>
  <input
    type="checkbox"
    role="switch"
    class="qol-switch"
    :aria-label="label"
    :checked="value"
    @change="change"
  />
</template>

<style>
.qol-switch {
  position: relative;
  flex: none;
  width: 36px;
  height: 20px;
  margin: 0;
  appearance: none;
  cursor: pointer;
  background-color: var(--ui-bg-accented, #3f3f46);
  border-radius: 999px;
  transition: background-color 0.15s;
}

.qol-switch::before {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  content: '';
  background-color: var(--ui-bg, #18181b);
  border-radius: 50%;
  transition: transform 0.15s;
}

.qol-switch:checked {
  background-color: var(--ui-primary, #3b82f6);
}

.qol-switch:checked::before {
  transform: translateX(16px);
}

@media (prefers-reduced-motion: reduce) {
  .qol-switch,
  .qol-switch::before {
    transition: none;
  }
}
</style>
