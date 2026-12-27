<script setup lang="ts">
import type { ShallowRef } from 'vue';

import AppIcon from '../shared/AppIcon.vue';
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
    <!-- Enter на кнопке плашки не должен заодно поставить отряд. -->
    <div
      class="qol-panel qol-squad"
      role="dialog"
      aria-label="Отряд"
      @keydown.enter.stop
      @keydown.esc.stop="onCancel"
    >
      <div class="qol-squad__row">
        <span class="qol-squad__name" :title="name">{{ name }}</span>
        <span class="qol-squad__count">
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
            class="qol-input qol-squad__input"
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
          class="qol-button qol-toggle"
          :aria-pressed="choice.isHidden"
          title="Игроки не увидят токены, пока вы их не покажете"
          @click="choice.isHidden = !choice.isHidden"
        >
          Скрыть
        </button>
        <button
          type="button"
          class="qol-button qol-toggle"
          :aria-pressed="choice.isFighting"
          title="Добавит в бой и бросит инициативу каждому. Если боя нет, начнёт его"
          @click="choice.isFighting = !choice.isFighting"
        >
          В бой
        </button>
        <button
          type="button"
          class="qol-button"
          title="Отменить"
          aria-label="Отменить"
          @click="onCancel"
        >
          <AppIcon name="close" />
        </button>
      </div>
      <div class="qol-muted qol-squad__note">
        Щёлкните по карте или нажмите Enter. Стрелки двигают прицел, Esc отменяет<template
          v-if="hitPointsNote"
        >
          · {{ hitPointsNote }}</template
        >
      </div>
      <!-- Пока мышь не на карте, места не считаны. -->
      <div
        v-if="fitting.value !== null && fitting.value < choice.count"
        class="qol-squad__note"
        role="status"
      >
        Поместится {{ fitting.value }} из {{ choice.count }}
      </div>
    </div>
  </Teleport>
</template>

<style>
/* Над быстрыми ячейками VTTG и панелью выделенного токена: вместе они занимают 105 px. */
.qol-squad {
  position: fixed;
  bottom: 113px;
  left: 50%;
  /* Готовить отряд можно и на паузе. Пауза VTTG — 3100, интерфейс стола — от 3200. */
  z-index: 3150;
  width: max-content;
  max-width: calc(100vw - 16px);
  font-size: 13px;
  line-height: 1.3;
  color: var(--ui-text, #e5e7eb);
  transform: translateX(-50%);
}

/*
 * Отряд ставят из списка «Существа», и раскрытый список лежит поверх плашки: справа он
 * с полосой значков занимает 366 px, слева 62 px у инструментов. Уже 1024 px он во весь экран.
 */
@media (1024px <= width < 1500px) {
  .qol-squad {
    left: calc(50vw - 152px);
    max-width: calc(100vw - 444px);
  }
}

/* Перерыв и голосование стоят там же, где теперь плашка: на время расстановки они выше. */
body:has(.qol-squad) :is(.qol-break, .qol-poll) {
  margin-bottom: 32px;
}

/* Здесь быстрые ячейки в два ряда, и с панелью токена выходит 147 px. */
@media (width < 1280px) {
  .qol-squad {
    bottom: 155px;
  }
}

/* В низком окне они ушли бы под верхнюю полосу стола. */
@media (width < 1280px) and (height >= 640px) {
  body:has(.qol-squad) :is(.qol-break, .qol-poll) {
    margin-bottom: 90px;
  }
}

.qol-squad__row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  justify-content: center;
}

.qol-squad__name {
  max-width: min(220px, 60vw);
  overflow: hidden;
  text-overflow: ellipsis;
  font-family: var(--qol-heading);
  font-size: 15px;
  white-space: nowrap;
}

.qol-squad__count {
  display: flex;
  gap: 2px;
  align-items: center;
}

.qol-squad__input {
  width: 36px;
  text-align: center;
}

.qol-squad__note {
  margin-top: 6px;
  font-size: 12px;
  text-align: center;
}
</style>
