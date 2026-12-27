<script setup lang="ts">
import { computed } from 'vue';

import { pickChoice } from '../shared/look';
import type { SettingValues } from '../sections';
import { type Pen, ringLook, SPIN_TIME } from './look';

const props = defineProps<{ values: SettingValues }>();

/** Половина токена в образце. */
const HALF = 30;

interface Mark {
  tag: 'circle' | 'rect' | 'path';
  [attribute: string]: string | number;
}

/** То же кольцо, что на сцене, только вместо Pixi — элементы SVG. */
function createPen(): { pen: Pen; marks: Mark[] } {
  const marks: Mark[] = [];
  let form: Mark = { tag: 'path' };
  const pen: Pen = {
    poly(points, close = true) {
      form = { tag: 'path', d: `M${points.join(' ')}${close ? 'Z' : ''}` };
      return pen;
    },
    circle(cx, cy, r) {
      form = { tag: 'circle', cx, cy, r };
      return pen;
    },
    roundRect(x, y, width, height, rx) {
      form = { tag: 'rect', x, y, width, height, rx };
      return pen;
    },
    fill({ color, alpha = 1 }) {
      marks.push({ ...form, fill: color, 'fill-opacity': alpha });
      return pen;
    },
    stroke({ color, width, alpha }) {
      const line = { stroke: color, 'stroke-width': width, 'stroke-opacity': alpha };
      marks.push({ ...form, fill: 'none', ...line });
      return pen;
    },
  };
  return { pen, marks };
}

const shape = computed(() =>
  pickChoice(ringLook['turn-ring-shape'], props.values['turn-ring-shape']),
);
const tokens = computed(() => {
  const color = pickChoice(ringLook['turn-ring-color'], props.values['turn-ring-color']);
  const width = pickChoice(ringLook['turn-ring-width'], props.values['turn-ring-width']);
  return [
    { x: 25, name: 'ходит', alpha: 0.95 },
    { x: 145, name: 'следующий', alpha: 0.35 },
  ].map(({ alpha, ...token }) => {
    const { pen, marks } = createPen();
    shape.value.draw(pen, HALF, { color, width, alpha });
    return { ...token, marks };
  });
});
</script>

<template>
  <svg class="qol-ring-sample" viewBox="0 0 230 150" role="img" aria-label="Образец кольца хода">
    <g v-for="token in tokens" :key="token.name" :transform="`translate(${token.x} 35)`">
      <g
        :class="{ 'qol-ring-sample__spin': shape.isSpinning }"
        :style="{ animationDuration: `${SPIN_TIME}ms` }"
      >
        <component
          :is="tag"
          v-for="({ tag, ...mark }, index) in token.marks"
          :key="index"
          v-bind="mark"
        />
      </g>
      <circle :cx="HALF" :cy="HALF" :r="HALF" fill="#8b8f86" />
      <text :x="HALF" y="98" text-anchor="middle" fill="#fff" font-size="12">{{ token.name }}</text>
    </g>
  </svg>
</template>

<style>
.qol-ring-sample {
  width: 260px;
  height: auto;
}

.qol-ring-sample__spin {
  /* Середина токена, см. HALF. */
  transform-origin: 30px 30px;
  animation: qol-ring-spin linear infinite;
}

@keyframes qol-ring-spin {
  to {
    transform: rotate(1turn);
  }
}

@media (prefers-reduced-motion: reduce) {
  .qol-ring-sample__spin {
    animation: none;
  }
}
</style>
