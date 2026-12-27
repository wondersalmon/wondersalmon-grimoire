<script setup lang="ts">
import { icons } from './icons';

defineProps<{ name: keyof typeof icons }>();
</script>

<template>
  <svg class="qol-icon" viewBox="0 0 24 24" aria-hidden="true">
    <path :d="icons[name]" />
  </svg>
</template>

<style>
.qol-icon {
  flex: none;
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentcolor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
