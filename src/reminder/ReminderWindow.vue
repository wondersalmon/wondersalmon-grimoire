<script setup lang="ts">
import { computed, ref } from 'vue';

import AppIcon from '../shared/AppIcon.vue';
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
  <div class="qol-reminder">
    <ul v-if="sorted.length > 0" class="qol-reminder__list">
      <li v-for="reminder in sorted" :key="reminder.id">
        <span class="qol-reminder__text">{{ reminder.text }}</span>
        <span class="qol-reminder__round">{{ describe(reminder) }}</span>
        <button
          type="button"
          class="qol-button"
          :aria-label="`Убрать напоминание: ${reminder.text}`"
          title="Убрать"
          @click="onRemove(reminder)"
        >
          <AppIcon name="close" />
        </button>
      </li>
    </ul>

    <form class="qol-reminder__form" @submit.prevent="save">
      <label>
        О чём напомнить
        <input
          v-model="text"
          class="qol-input"
          type="text"
          :maxlength="isPersonal ? MAX_PERSONAL_TEXT : MAX_TEXT"
          autofocus
        />
      </label>
      <label>
        Через сколько раундов
        <input
          v-model.number="rounds"
          class="qol-input"
          type="number"
          min="0"
          :max="MAX_ROUNDS"
          step="1"
        />
      </label>
      <p class="qol-reminder__hint">{{ hint }}</p>
      <label v-if="!isPersonal">
        Написать в чат
        <select v-model="audience" class="qol-input">
          <option value="none">Не писать, только уведомление</option>
          <option value="gm">Только мастерам</option>
          <option value="all">Всем</option>
        </select>
      </label>
      <button type="submit" class="qol-button qol-button--main" :disabled="!canSave">
        Напомнить
      </button>
    </form>
  </div>
</template>

<style>
.qol-reminder,
.qol-reminder__form {
  display: grid;
  gap: 12px;
}

.qol-reminder__list {
  display: grid;
  gap: 6px;
  padding: 0 0 12px;
  margin: 0;
  list-style: none;
  border-bottom: 1px solid var(--ui-border, #3f3f46);
}

.qol-reminder__list li {
  display: flex;
  gap: 8px;
  align-items: center;
}

.qol-reminder__text {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

.qol-reminder__round,
.qol-reminder__hint {
  margin: 0;
  font-size: 13px;
  color: var(--ui-text-muted, #a1a1aa);
}

.qol-reminder__round {
  white-space: nowrap;
}

.qol-reminder label {
  display: grid;
  gap: 6px;
}

.qol-reminder .qol-input {
  width: 100%;
  height: 34px;
  padding: 0 10px;
}
</style>
