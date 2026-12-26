<script setup lang="ts">
import type { ShallowRef } from 'vue';

import { FADE, type Shown } from './caption';

defineProps<{
  title: Readonly<ShallowRef<Shown | null>>;
  place?: 'top';
  /** Есть только у мастера: закрепляет титр или отпускает. */
  onPin?: () => void;
  font: Readonly<ShallowRef<string>>;
  /** Во сколько раз крупнее обычного. */
  size: Readonly<ShallowRef<number>>;
  /** `null` — белый текст с коралловой чертой. */
  color: Readonly<ShallowRef<string | null>>;
  /** Класс фона. */
  background: Readonly<ShallowRef<string>>;
}>();
</script>

<template>
  <!-- Слой модуля узкий и лежит под паузой, а титр занимает весь экран. -->
  <Teleport to="body">
    <div
      v-if="title.value"
      :key="title.value.id"
      class="qol-title"
      :class="[
        background.value,
        {
          'qol-title--top': place === 'top',
          'qol-title--pinned': title.value.duration === null,
          'qol-title--leaving': title.value.isLeaving,
        },
      ]"
      role="status"
      :style="{
        animationDuration: `${title.value.isLeaving ? FADE : (title.value.duration ?? 0)}ms`,
        fontFamily: font.value,
        '--qol-title-scale': size.value,
        ...(color.value && { color: color.value, '--qol-accent': color.value }),
      }"
    >
      <span class="qol-title__text">
        {{ title.value.text }}
        <button
          v-if="onPin && !title.value.isLeaving"
          type="button"
          class="qol-title__pin"
          :aria-pressed="title.value.duration === null"
          :aria-label="title.value.duration === null ? 'Убрать титр у всех' : 'Закрепить титр у всех'"
          :title="title.value.duration === null ? 'Убрать у всех' : 'Закрепить у всех'"
          @click="onPin"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M9 4h6l-1 6 3 3H7l3-3zM12 13v7" />
          </svg>
        </button>
      </span>
    </div>
  </Teleport>
</template>

<style>
.qol-title {
  position: fixed;
  inset: 0;
  /* Пауза VTTG — 3100, интерфейс стола — от 3200. */
  z-index: 3150;
  display: grid;
  align-content: center;
  font-size: calc(clamp(28px, 6vw, 84px) * var(--qol-title-scale, 1));
  line-height: 1.15;
  color: #fff;
  text-align: center;
  text-wrap: balance;
  overflow-wrap: anywhere;
  text-shadow:
    0 0 24px rgb(0 0 0 / 90%),
    0 2px 6px rgb(0 0 0 / 90%);
  pointer-events: none;
  animation: qol-title linear both;
}

.qol-title__text {
  display: grid;
  place-items: center;
  padding: 10vh 8vw;
}

/* В середине фон плотный: сквозь титр не должно просвечивать слово «Пауза». */
.qol-title--spot {
  background: radial-gradient(closest-side, rgb(0 0 0 / 88%) 45%, transparent);
}

.qol-title--band .qol-title__text {
  padding-block: 5vh;
  background: linear-gradient(
    transparent,
    rgb(0 0 0 / 88%) 20%,
    rgb(0 0 0 / 88%) 80%,
    transparent
  );
}

.qol-title--full {
  background: rgb(0 0 0 / 88%);
}

/* Черта стоит между текстом и кнопкой, у игроков — последней. */
.qol-title__text::after {
  order: 1;
  width: 72px;
  height: 2px;
  margin-top: 16px;
  content: '';
  background: var(--qol-accent);
}

/* Титр пропускает щелчки к столу, ловит их только кнопка. */
.qol-title__pin {
  display: grid;
  order: 2;
  place-items: center;
  width: 36px;
  height: 36px;
  padding: 0;
  margin-top: 14px;
  color: #fff;
  pointer-events: auto;
  cursor: pointer;
  background-color: rgb(0 0 0 / 60%);
  border: 1px solid rgb(255 255 255 / 30%);
  border-radius: 8px;
}

.qol-title__pin:hover {
  background-color: rgb(60 60 60 / 90%);
}

.qol-title__pin[aria-pressed='true'] {
  color: var(--qol-on-accent);
  background-color: var(--qol-accent);
}

.qol-title__pin:focus-visible {
  outline: 2px solid var(--ui-primary, #3b82f6);
  outline-offset: 2px;
}

.qol-title__pin svg {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentcolor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

/* Ниже стоит панель перерыва. */
.qol-title--top {
  bottom: 50vh;
}

/* У половины экрана нижний край затемнения мягкий. */
.qol-title--full.qol-title--top {
  background: linear-gradient(rgb(0 0 0 / 88%) 70%, transparent);
}

.qol-title--pinned {
  animation: none;
}

.qol-title--leaving {
  animation: qol-title-leave linear both;
}

@keyframes qol-title-leave {
  to {
    opacity: 0;
  }
}

@keyframes qol-title {
  0%,
  100% {
    opacity: 0;
  }

  12%,
  80% {
    opacity: 1;
  }
}
</style>
