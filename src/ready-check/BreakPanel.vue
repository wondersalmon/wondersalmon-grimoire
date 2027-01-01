<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';

import AppIcon from '../shared/AppIcon.vue';
import type { BreakRoom } from './breakRoom';
import { toImageUrl } from './portrait';
import type { Person, Status } from './protocol';

const props = defineProps<{
  room: BreakRoom;
  /** Картинка персонажа участника, если он виден отсюда. */
  findPortrait: (userId: string) => string | undefined;
}>();

const LABELS: Record<Status, string> = {
  waiting: 'нет ответа',
  back: 'на месте',
  away: 'перерыв',
};
const NEXT: Record<Status, Status> = { waiting: 'back', back: 'away', away: 'back' };
const ANSWERS = [
  { status: 'away', label: 'Отхожу' },
  { status: 'back', label: 'Я здесь' },
] as const;
/** Отметка не только цветом: его различают не все. */
const MARKS = { waiting: 'dots', back: 'check', away: 'clock' } as const;
const COUNTDOWNS = [5, 10, 15];

const now = ref(Date.now());

/** Картинки, которые не открылись: вместо них первая буква имени. */
const broken = reactive(new Set<string>());

const state = computed(() => props.room.current.value);
/** Свою отметку показываем сразу, не дожидаясь мастера. */
const people = computed(() => {
  const status = props.room.pending.value;
  const known = state.value?.people ?? [];
  return status
    ? known.map((it) => (it.userId === props.room.userId ? { ...it, status } : it))
    : known;
});
const players = computed(() =>
  people.value
    .filter((it) => !(props.room.isGM && it.userId === props.room.userId))
    .map((person) => {
      const path = props.findPortrait(person.userId) ?? person.avatar;
      const url = path && toImageUrl(path);
      return { person, portrait: url && !broken.has(url) ? url : null };
    }),
);
const mine = computed(
  () =>
    props.room.pending.value ??
    people.value.find(({ userId }) => userId === props.room.userId)?.status,
);
const isEveryoneBack = computed(
  () => players.value.length > 0 && players.value.every(({ person }) => person.status === 'back'),
);

const startedAt = computed(() =>
  new Date(state.value?.startedAt ?? 0).toLocaleTimeString('ru', {
    hour: '2-digit',
    minute: '2-digit',
  }),
);
const countdown = computed(() => {
  const endsAt = state.value?.endsAt;
  if (typeof endsAt !== 'number') return null;
  const seconds = Math.max(0, Math.ceil((endsAt - now.value) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
});

/** Какой отсчёт запустили отсюда. Если его сменил другой мастер, отметки нет. */
const started = ref<{ minutes: number; endsAt: number } | null>(null);
const chosenMinutes = computed(() =>
  started.value && started.value.endsAt === state.value?.endsAt ? started.value.minutes : null,
);

function startCountdown(minutes: number): void {
  props.room.setCountdown(minutes);
  const endsAt = state.value?.endsAt;
  started.value = typeof endsAt === 'number' ? { minutes, endsAt } : null;
}

// Часы идут, только пока есть что отсчитывать.
watch(
  () => state.value?.endsAt,
  (endsAt, _, onCleanup) => {
    now.value = Date.now();
    if (typeof endsAt !== 'number') return;
    const timer = setInterval(() => {
      now.value = Date.now();
      if (now.value >= endsAt) clearInterval(timer);
    }, 1000);
    onCleanup(() => clearInterval(timer));
  },
  { immediate: true },
);

const initialOf = (name: string): string => [...name.trim()][0]?.toUpperCase() ?? '?';

function toggle(person: Person): void {
  props.room.answer(NEXT[person.status], person);
}
</script>

<template>
  <!-- Слой модуля лежит под паузой, а перерыв всегда идёт на ней. -->
  <Teleport to="body">
    <section
      v-if="state"
      class="qol-panel qol-break"
      :class="{ 'qol-break--player': !room.isGM }"
      aria-label="Перерыв"
    >
      <header class="qol-break__head">
        <strong>{{ isEveryoneBack ? 'Все на месте!' : 'Перерыв' }}</strong>
        <span class="qol-muted">с {{ startedAt }}</span>
        <span v-if="countdown" class="qol-break__countdown" role="timer">
          {{ countdown === '0:00' ? 'время вышло' : countdown }}
        </span>
        <button
          v-if="room.isGM"
          type="button"
          class="qol-button qol-break__close"
          data-ui-id="grimoire-break-end"
          title="Закончить перерыв"
          aria-label="Закончить перерыв"
          @click="room.close"
        >
          <AppIcon name="close" />
        </button>
      </header>

      <p v-if="players.length === 0" class="qol-muted qol-break__empty">Игроков пока нет</p>
      <ul v-else class="qol-break__people">
        <li v-for="{ person, portrait } in players" :key="person.userId">
          <component
            :is="room.isGM ? 'button' : 'div'"
            :type="room.isGM ? 'button' : undefined"
            class="qol-break__person"
            :class="`qol-break__person--${person.status}`"
            :title="room.isGM ? 'Сменить отметку за игрока' : undefined"
            @click="room.isGM && toggle(person)"
          >
            <span class="qol-break__face">
              <img
                v-if="portrait"
                class="qol-break__portrait"
                :src="portrait"
                alt=""
                @error="broken.add(portrait)"
              />
              <span v-else class="qol-break__portrait" aria-hidden="true">
                {{ initialOf(person.name) }}
              </span>
              <span class="qol-break__mark"><AppIcon :name="MARKS[person.status]" /></span>
            </span>
            <span class="qol-break__name">{{ person.name }}</span>
            <span class="qol-break__status">{{ LABELS[person.status] }}</span>
          </component>
        </li>
      </ul>

      <footer class="qol-break__actions">
        <template v-if="room.isGM">
          <span class="qol-muted">Отсчёт, мин:</span>
          <button
            v-for="minutes in COUNTDOWNS"
            :key="minutes"
            type="button"
            class="qol-button qol-break__minutes"
            :aria-pressed="chosenMinutes === minutes"
            @click="startCountdown(minutes)"
          >
            {{ minutes }}
          </button>
          <button
            v-if="countdown"
            type="button"
            class="qol-button"
            @click="room.setCountdown(null)"
          >
            Без отсчёта
          </button>
        </template>
        <template v-else>
          <button
            v-for="{ status, label } in ANSWERS"
            :key="status"
            type="button"
            class="qol-button qol-break__answer"
            :aria-pressed="mine === status"
            @click="room.answer(status)"
          >
            {{ label }}
          </button>
        </template>
      </footer>
    </section>
  </Teleport>
</template>

<style>
.qol-break {
  position: fixed;
  /* Выше быстрых ячеек и плашки «Ваш ход». */
  bottom: 180px;
  left: 50%;
  /* Пауза VTTG — 3100, интерфейс стола — от 3200. */
  z-index: 3150;
  display: grid;
  gap: 10px;
  width: max-content;
  min-width: min(320px, calc(100vw - 32px));
  max-width: min(560px, calc(100vw - 32px));
  max-height: 40vh;
  overflow-y: auto;
  font-size: 13px;
  line-height: 1.3;
  color: var(--ui-text, #e5e7eb);
  transform: translateX(-50%);
}

/* Два класса: общие стили есть в каждом модуле, и у загруженного позже они перебили бы один. */
.qol-panel.qol-break {
  padding: 12px 14px;
  background-color: var(--ui-bg, #18181b);
}

/* У игрока посередине экрана слово «Пауза» с пояснением: закрываем их целиком. */
.qol-break--player {
  top: 50%;
  bottom: auto;
  align-content: center;
  min-width: min(480px, calc(100vw - 32px));
  min-height: 230px;
  transform: translate(-50%, -50%);
}

.qol-break__head,
.qol-break__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  align-items: center;
}

.qol-break__head strong {
  font-family: var(--qol-heading);
  font-size: 18px;
  font-weight: 400;
}

.qol-break__countdown {
  font-size: 17px;
  color: var(--qol-accent-text);
  font-variant-numeric: tabular-nums;
}

.qol-break__close {
  margin-left: auto;
}

.qol-break__empty {
  margin: 0;
}

.qol-break__people {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: center;
  padding: 0;
  margin: 0;
  list-style: none;
}

.qol-break__person {
  --qol-break-color: var(--ui-border-accented, #52525b);

  box-sizing: border-box;
  display: grid;
  justify-items: center;
  width: 96px;
  height: 100%;
  padding: 8px 6px;
  font: inherit;
  color: inherit;
  text-align: center;
  background-color: var(--ui-bg-elevated, #27272a);
  border: 1px solid transparent;
  border-radius: 8px;
}

button.qol-break__person {
  cursor: pointer;
}

button.qol-break__person:hover {
  border-color: var(--ui-border-accented, #52525b);
}

.qol-break__person:focus-visible {
  outline: 2px solid var(--ui-primary, #3b82f6);
  outline-offset: 1px;
}

.qol-break__person--back {
  --qol-break-color: var(--ui-success, #22c55e);
}

.qol-break__person--away {
  --qol-break-color: var(--ui-warning, #eab308);
}

.qol-break__face {
  position: relative;
  margin-bottom: 6px;
}

.qol-break__mark {
  position: absolute;
  right: -3px;
  bottom: -3px;
  display: grid;
  place-items: center;
  box-sizing: border-box;
  width: 20px;
  height: 20px;
  color: #18181b;
  background-color: var(--qol-break-color);
  border: 2px solid var(--ui-bg-elevated, #27272a);
  border-radius: 50%;
}

.qol-break__person--waiting .qol-break__mark {
  color: var(--ui-text-highlighted, #fff);
}

.qol-break__mark svg {
  width: 12px;
  height: 12px;
  stroke-width: 3;
}

.qol-break__portrait {
  box-sizing: border-box;
  display: grid;
  place-items: center;
  width: 56px;
  height: 56px;
  font-size: 24px;
  font-weight: 600;
  object-fit: cover;
  background-color: var(--ui-bg-accented, #3f3f46);
  border: 3px solid var(--qol-break-color);
  border-radius: 50%;
}

.qol-break__person--away .qol-break__portrait {
  filter: grayscale(1);
  opacity: 0.6;
}

.qol-break__name {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.qol-break__status {
  font-size: 12px;
  color: var(--ui-text-muted, #a1a1aa);
}

.qol-break__person--back .qol-break__status,
.qol-break__person--away .qol-break__status {
  color: var(--ui-text, #e5e7eb);
}

.qol-button.qol-break__minutes {
  min-width: 32px;
  color: var(--ui-text, #e5e7eb);
  border: 1px solid var(--ui-border-accented, #52525b);
}

.qol-button.qol-break__minutes[aria-pressed='true']:not(:disabled) {
  color: var(--qol-on-accent);
  background-color: var(--qol-accent);
  border-color: var(--qol-accent);
}

.qol-button.qol-break__answer {
  flex: 1;
  height: 32px;
  color: var(--ui-text, #e5e7eb);
  background-color: var(--ui-bg-elevated, #27272a);
}

.qol-break .qol-break__answer:hover:not(:disabled) {
  background-color: var(--ui-bg-accented, #3f3f46);
}

/* Точнее, чем .qol-button:hover: выбранное не гаснет под мышью. */
.qol-button.qol-break__answer[aria-pressed='true']:not(:disabled) {
  color: var(--qol-on-accent);
  background-color: var(--qol-accent);
}

/* Вместе с голосованием на низком экране: встаёт справа от него. */
@media (540px <= width < 1200px) and (height < 900px) {
  body:has(.qol-poll) .qol-break {
    top: var(--qol-header-height);
    right: 62px;
    bottom: auto;
    left: auto;
    width: calc(50vw - 68px);
    max-height: calc(100vh - var(--qol-header-height) - 10px);
    transform: none;
  }
}

/* На телефоне — под ним, в нижней половине экрана. */
@media (width < 540px), (width < 760px) and (height >= 900px) {
  body:has(.qol-poll) .qol-break {
    top: calc((100vh + var(--qol-header-height)) / 2);
    bottom: auto;
    width: calc(100vw - 32px);
    max-height: calc((100vh - var(--qol-header-height) - 20px) / 2);
    transform: translateX(-50%);
  }
}

/* В обоих случаях лица мельче, а прокручиваются только они. */
@media (width < 760px), (width < 1200px) and (height < 900px) {
  body:has(.qol-poll) .qol-break {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  body:has(.qol-poll) .qol-break :is(.qol-break__head, .qol-break__actions) {
    flex: none;
  }

  body:has(.qol-poll) .qol-break__people {
    gap: 6px;
    justify-content: start;
    min-height: 0;
    overflow-y: auto;
  }

  body:has(.qol-poll) .qol-break__people li {
    width: calc(50% - 3px);
  }

  body:has(.qol-poll) .qol-break__person {
    grid-template-columns: auto minmax(0, 1fr);
    gap: 0 10px;
    align-items: center;
    justify-items: start;
    width: 100%;
    padding: 6px 8px;
    text-align: left;
  }

  body:has(.qol-poll) .qol-break__person:focus-visible {
    outline-offset: -2px;
  }

  body:has(.qol-poll) .qol-break__face {
    grid-row: 1 / 3;
    margin: 0;
  }

  body:has(.qol-poll) .qol-break__portrait {
    width: 34px;
    height: 34px;
    font-size: 16px;
    border-width: 2px;
  }
}
</style>
