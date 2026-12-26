<script setup lang="ts">
import { computed, ref } from 'vue';

import {
  type Audience,
  type Draft,
  type Due,
  MAX_PERSONAL_TEXT,
  MAX_ROUNDS,
  MAX_TEXT,
  type Reminder,
} from './schedule';

const props = defineProps<{
  /** Напоминания, которые у этого участника уже стоят. */
  reminders: readonly Reminder[];
  /** Срок для введённого числа раундов. `null` — участник уже не в бою. */
  plan: (rounds: number) => Due | null;
  /** Игрок напоминает себе: в чат такое не пишем. */
  isPersonal?: boolean;
  /** Возвращает `false`, если сохранить не вышло. */
  onAdd: (draft: Draft) => Promise<boolean>;
  onRemove: (reminder: Reminder) => void;
}>();

const text = ref('');
/** Пустое поле `v-model.number` отдаёт строкой. */
const rounds = ref<number | string>(1);
const audience = ref<Audience>('none');
const isSaving = ref(false);

const validRounds = computed(() => {
  const value = rounds.value;
  const isValid = typeof value === 'number' && Number.isInteger(value);
  return isValid && value >= 0 && value <= MAX_ROUNDS ? value : null;
});
const due = computed(() => (validRounds.value === null ? null : props.plan(validRounds.value)));
const canSave = computed(() => text.value.trim() !== '' && due.value !== null && !isSaving.value);
const sorted = computed(() => [...props.reminders].sort((a, b) => a.round - b.round));

function describe({ round, lastRound }: Due): string {
  return lastRound > round ? `раунд ${round} или ${lastRound}` : `раунд ${round}`;
}

const hint = computed(() => {
  if (validRounds.value === null) return `Введите целое число от 0 до ${MAX_ROUNDS}`;
  if (!due.value) return 'Этот участник сейчас не в бою';
  const { round, lastRound } = due.value;
  if (lastRound > round) {
    return `Сработает в начале ближайшего хода: раунд ${round}, а если ход уже прошёл — ${lastRound}`;
  }
  return `Сработает в начале хода: раунд ${round}`;
});

async function save(): Promise<void> {
  if (!canSave.value || validRounds.value === null) return;
  isSaving.value = true;
  try {
    const draft = { text: text.value.trim(), rounds: validRounds.value, audience: audience.value };
    if (await props.onAdd(draft)) text.value = '';
  } finally {
    isSaving.value = false;
  }
}
</script>

<template>
  <div class="reminder-window">
    <ul v-if="sorted.length > 0" class="reminder-window__list">
      <li v-for="reminder in sorted" :key="reminder.id">
        <span class="reminder-window__text">{{ reminder.text }}</span>
        <span class="reminder-window__round">{{ describe(reminder) }}</span>
        <button
          type="button"
          :aria-label="`Убрать напоминание: ${reminder.text}`"
          title="Убрать"
          @click="onRemove(reminder)"
        >
          ✕
        </button>
      </li>
    </ul>

    <form class="reminder-window__form" @submit.prevent="save">
      <label>
        О чём напомнить
        <input v-model="text" type="text" :maxlength="isPersonal ? MAX_PERSONAL_TEXT : MAX_TEXT" autofocus />
      </label>
      <label>
        Через сколько раундов
        <input v-model.number="rounds" type="number" min="0" :max="MAX_ROUNDS" step="1" />
      </label>
      <p class="reminder-window__hint">{{ hint }}</p>
      <label v-if="!isPersonal">
        Написать в чат
        <select v-model="audience">
          <option value="none">Не писать, только уведомление</option>
          <option value="gm">Только мастерам</option>
          <option value="all">Всем</option>
        </select>
      </label>
      <button type="submit" :disabled="!canSave">Напомнить</button>
    </form>
  </div>
</template>

<style>
.reminder-window,
.reminder-window__form {
  display: grid;
  gap: 12px;
}

.reminder-window__list {
  display: grid;
  gap: 6px;
  padding: 0 0 12px;
  margin: 0;
  list-style: none;
  border-bottom: 1px solid var(--ui-border, #3f3f46);
}

.reminder-window__list li {
  display: flex;
  gap: 8px;
  align-items: center;
}

.reminder-window__text {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

.reminder-window__round,
.reminder-window__hint {
  margin: 0;
  font-size: 13px;
  color: var(--ui-text-muted, #a1a1aa);
}

.reminder-window__round {
  white-space: nowrap;
}

.reminder-window label {
  display: grid;
  gap: 4px;
}

.reminder-window input,
.reminder-window select,
.reminder-window button {
  padding: 6px 10px;
  font: inherit;
  color: var(--ui-text, #e5e7eb);
  background-color: var(--ui-bg-elevated, #27272a);
  border: 1px solid var(--ui-border-accented, #52525b);
  border-radius: 6px;
}

.reminder-window button {
  justify-self: start;
  cursor: pointer;
}

.reminder-window button:disabled {
  cursor: default;
  opacity: 0.5;
}

.reminder-window :is(input, select, button):focus-visible {
  outline: 2px solid var(--ui-primary, #3b82f6);
  outline-offset: 1px;
}
</style>
