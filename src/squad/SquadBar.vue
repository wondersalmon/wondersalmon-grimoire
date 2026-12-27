<script setup lang="ts">
import type { ShallowRef } from 'vue';

import { MAX_COUNT, type SquadChoice } from './choice';

defineProps<{
  name: string;
  /** Что будет с хитами. Пусто — ничего не известно. */
  hitPointsNote: string;
  /** Плашка меняет его сама. */
  choice: SquadChoice;
  /** Скольким хватает места под мышью. */
  fitting: Readonly<ShallowRef<number | null>>;
  onCancel: () => void;
}>();

const limit = (count: number) => Math.min(MAX_COUNT, Math.max(1, Math.round(count) || 1));

/** Щелчок по карте приходит раньше `change`, поэтому число берём сразу. Пустое поле и ноль ждут `change`. */
function onInput(choice: SquadChoice, event: Event): void {
  const count = Number((event.target as HTMLInputElement).value);
  if (count >= 1) choice.count = limit(count);
}

function onType(choice: SquadChoice, event: Event): void {
  const input = event.target as HTMLInputElement;
  choice.count = limit(Number(input.value));
  // Число могло не измениться, тогда Vue поле не перепишет.
  input.value = String(choice.count);
}
</script>

<template>
  <Teleport to="body">
    <div class="qol-panel squad-bar" role="dialog" aria-label="Отряд" @keydown.esc.stop="onCancel">
      <div class="squad-bar__row">
        <span class="squad-bar__name" :title="name">{{ name }}</span>
        <span class="squad-bar__count">
          <button
            type="button"
            class="qol-button"
            aria-label="Меньше"
            :disabled="choice.count <= 1"
            @click="choice.count = limit(choice.count - 1)"
          >
            −
          </button>
          <input
            class="qol-input squad-bar__input"
            type="text"
            inputmode="numeric"
            aria-label="Сколько поставить"
            :value="choice.count"
            @focus="($event.target as HTMLInputElement).select()"
            @input="onInput(choice, $event)"
            @change="onType(choice, $event)"
            @keydown.enter="($event.target as HTMLInputElement).blur()"
          />
          <button
            type="button"
            class="qol-button"
            aria-label="Больше"
            :disabled="choice.count >= MAX_COUNT"
            @click="choice.count = limit(choice.count + 1)"
          >
            +
          </button>
        </span>
        <button
          type="button"
          class="qol-button squad-bar__toggle"
          :aria-pressed="choice.isHidden"
          title="Игроки не увидят токены, пока вы их не покажете"
          @click="choice.isHidden = !choice.isHidden"
        >
          Скрыть
        </button>
        <button
          type="button"
          class="qol-button squad-bar__toggle"
          :aria-pressed="choice.isFighting"
          title="Добавит в бой и бросит инициативу каждому. Если боя нет, начнёт его"
          @click="choice.isFighting = !choice.isFighting"
        >
          В бой
        </button>
        <button type="button" class="qol-button" title="Отменить" aria-label="Отменить" @click="onCancel">
          ✕
        </button>
      </div>
      <div class="qol-muted squad-bar__note">
        Щёлкните по карте, чтобы поставить<template v-if="hitPointsNote"> · {{ hitPointsNote }}</template>
      </div>
      <!-- Пока мышь не на карте, места не считаны. -->
      <div v-if="fitting.value !== null && fitting.value < choice.count" class="squad-bar__note" role="status">
        Поместится {{ fitting.value }} из {{ choice.count }}
      </div>
    </div>
  </Teleport>
</template>

<style>
/* Над панелью быстрых действий VTTG. */
.squad-bar {
  position: fixed;
  bottom: 84px;
  left: 50%;
  z-index: 40;
  width: max-content;
  max-width: calc(100vw - 16px);
  font-size: 13px;
  line-height: 1.3;
  color: var(--ui-text, #e5e7eb);
  transform: translateX(-50%);
}

.squad-bar__row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  justify-content: center;
}

.squad-bar__name {
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  font-family: var(--qol-heading);
  font-size: 15px;
  white-space: nowrap;
}

.squad-bar__count {
  display: flex;
  gap: 2px;
  align-items: center;
}

.squad-bar__input {
  width: 36px;
  text-align: center;
}

.squad-bar__toggle {
  padding: 0 10px;
  border: 1px solid var(--ui-border-accented, #52525b);
}

.squad-bar__toggle[aria-pressed='true'],
.squad-bar__toggle[aria-pressed='true']:hover:not(:disabled) {
  color: var(--qol-on-accent);
  background-color: var(--qol-accent);
  border-color: var(--qol-accent);
}

.squad-bar__note {
  margin-top: 6px;
  font-size: 12px;
  text-align: center;
}
</style>
