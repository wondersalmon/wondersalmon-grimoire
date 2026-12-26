<script setup lang="ts">
import { computed, ref } from 'vue';

import { pickChoice } from '../shared/look';
import type { SettingValues } from '../sections';
import BossBars from './BossBars.vue';
import type { Boss } from './bosses';
import { bossLook } from './look';

const props = defineProps<{ values: SettingValues }>();

const MAX = 178;
const HIT = 35;
const health = ref(110);

const bosses = computed<Boss[]>(() => [
  {
    target: { kind: 'token', id: 'sample', sceneId: 'sample' },
    name: 'Красный дракон',
    since: 0,
    reading: {
      entityName: 'Красный дракон',
      mode: 'bar',
      stateLabel: '',
      resource: { current: health.value, max: MAX, temp: 0 },
      canSeeNumbers: true,
    },
  },
]);
const size = computed(() => pickChoice(bossLook['boss-bar-size'], props.values['boss-bar-size']));
const color = computed(() =>
  pickChoice(bossLook['boss-bar-color'], props.values['boss-bar-color']),
);
const fill = computed(() => pickChoice(bossLook['boss-bar-fill'], props.values['boss-bar-fill']));
const frame = computed(() =>
  pickChoice(bossLook['boss-bar-frame'], props.values['boss-bar-frame']),
);

const hit = () => (health.value = health.value > HIT ? health.value - HIT : MAX);
const ignore = async () => {};
/** Одним объектом: сами по себе ссылки шаблон передал бы уже раскрытыми. */
const look = {
  bosses,
  size,
  color,
  fill,
  frame,
  isGM: () => false,
  configure: () => {},
  rename: ignore,
  remove: ignore,
};
</script>

<template>
  <div class="qol-boss-sample">
    <BossBars v-bind="look" />
  </div>
  <button type="button" class="qol-title-sample__play" @click="hit">Ударить</button>
</template>

<style>
/* Как на сцене, только мельче: иначе крупный размер не поместится. */
.qol-boss-sample {
  display: grid;
  justify-items: center;
  width: 370px;
  color: var(--ui-text, #e5e7eb);
  zoom: 0.8;
}

.qol-boss-sample .qol-boss--large {
  width: 100%;
}

.qol-boss-sample .qol-boss:not(.qol-boss--large, .qol-boss--compact) {
  width: 310px;
}

.qol-boss-sample .qol-boss--compact {
  width: 230px;
}
</style>
