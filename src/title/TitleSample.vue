<script setup lang="ts">
import { computed, ref } from 'vue';

import { pickChoice } from '../shared/look';
import type { SettingValues } from '../sections';
import { titleLook } from './look';

const props = defineProps<{ values: SettingValues }>();

const look = computed(() => {
  const { values } = props;
  return {
    font: pickChoice(titleLook['title-font'], values['title-font']),
    size: pickChoice(titleLook['title-size'], values['title-size']),
    color: pickChoice(titleLook['title-color'], values['title-color']),
    background: pickChoice(titleLook['title-background'], values['title-background']),
    time: pickChoice(titleLook['title-time'], values['title-time']),
  };
});

/** Растёт с каждым показом: новый ключ запускает анимацию заново. */
const plays = ref(0);
</script>

<template>
  <div
    :key="plays"
    class="qol-title qol-title-sample"
    :class="[look.background, { 'qol-title--pinned': plays === 0 }]"
    :style="{
      animationDuration: `${look.time}ms`,
      fontFamily: look.font,
      '--qol-title-scale': look.size,
      ...(look.color && { color: look.color, '--qol-accent': look.color }),
    }"
  >
    <span class="qol-title__text">Три дня спустя</span>
  </div>
  <button type="button" class="qol-title-sample__play" @click="plays += 1">Показать</button>
</template>

<style>
.qol-title.qol-title-sample {
  position: absolute;
  z-index: auto;
  font-size: calc(22px * var(--qol-title-scale, 1));
}

.qol-title-sample .qol-title__text {
  padding: 14px 8px;
}

.qol-title-sample .qol-title__text::after {
  width: 34px;
  margin-top: 8px;
}

.qol-title-sample__play {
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
