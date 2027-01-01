<script setup lang="ts">
import { computed, nextTick, useTemplateRef } from 'vue';

import AppIcon from '../shared/AppIcon.vue';
import type { PollRoom } from './pollRoom';

const props = defineProps<{ room: PollRoom }>();

const poll = computed(() => props.room.current.value);
const isMine = computed(() => !!poll.value && props.room.isMine(poll.value));
/** Кнопки есть, пока голосование идёт и ведёт его кто-то другой. */
const canVote = computed(() => !!poll.value && !poll.value.counts && !isMine.value);
const options = computed(() =>
  (poll.value?.options ?? []).map((label, index) => {
    const names = [...props.room.votes.value.values()]
      .filter(({ option }) => option === index)
      .map(({ name }) => name);
    const counts = poll.value?.counts;
    const count = counts ? counts[index]! : names.length;
    return { label, count, names, isBest: !!counts && count > 0 && count === Math.max(...counts) };
  }),
);
/** Итог словами для программ чтения с экрана. */
const result = computed(() => {
  if (!poll.value?.counts) return '';
  const counts = options.value.map(({ label, count }) => `${label} — ${count}`).join(', ');
  return `Голосование закончено. ${poll.value.text}: ${counts}`;
});

const expandButton = useTemplateRef<HTMLButtonElement>('expandButton');
const hideButton = useTemplateRef<HTMLButtonElement>('hideButton');

/** Нажатая кнопка пропадает, поэтому фокус переходит на ту, что её сменила. */
async function collapse(): Promise<void> {
  props.room.hide();
  await nextTick();
  expandButton.value?.focus();
}
async function expand(): Promise<void> {
  props.room.expand();
  await nextTick();
  hideButton.value?.focus();
}
</script>

<template>
  <!-- Слой модуля лежит под паузой, а голосовать можно и на ней. -->
  <Teleport to="body">
    <!-- Стоит на странице заранее: появившуюся вместе с текстом программы чтения с экрана пропускают. -->
    <p class="qol-poll-result" role="status">{{ result }}</p>
    <button
      v-if="poll && room.isCollapsed.value"
      ref="expandButton"
      type="button"
      class="qol-button qol-panel qol-poll qol-poll--collapsed"
      :title="poll.text"
      aria-label="Развернуть голосование"
      @click="expand"
    >
      Голосование
    </button>
    <section v-else-if="poll" class="qol-panel qol-poll" aria-label="Голосование">
      <header class="qol-poll__head">
        <strong>{{ poll.text }}</strong>
        <button
          v-if="poll.counts || !isMine"
          ref="hideButton"
          type="button"
          class="qol-button"
          :title="poll.counts ? 'Скрыть' : 'Свернуть'"
          :aria-label="poll.counts ? 'Скрыть голосование' : 'Свернуть голосование'"
          @click="collapse"
        >
          <AppIcon name="close" />
        </button>
      </header>

      <ul class="qol-poll__options">
        <li v-for="({ label, count, names, isBest }, index) in options" :key="index">
          <button
            v-if="canVote"
            type="button"
            class="qol-button qol-poll__option"
            :aria-pressed="room.myVote.value === index"
            @click="room.vote(index)"
          >
            {{ label }}
          </button>
          <div v-else class="qol-poll__option" :class="{ 'qol-poll__option--best': isBest }">
            <span><AppIcon v-if="isBest" name="check" /> {{ label }}</span>
            <span class="qol-poll__count">{{ count }}</span>
            <span v-if="!poll.counts && names.length > 0" class="qol-muted qol-poll__names">
              {{ names.join(', ') }}
            </span>
          </div>
        </li>
      </ul>

      <footer v-if="!poll.counts" class="qol-poll__foot">
        <template v-if="isMine">
          <span class="qol-muted">Голосов: {{ room.votes.value.size }}</span>
          <button type="button" class="qol-button qol-poll__finish" @click="room.finish">
            Закончить
          </button>
        </template>
        <span v-else class="qol-muted">
          {{ room.myVote.value === null ? 'Выберите вариант' : 'Голос можно сменить' }}
        </span>
      </footer>
    </section>
  </Teleport>
</template>

<style>
.qol-poll-result {
  position: fixed;
  width: 1px;
  height: 1px;
  margin: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.qol-poll {
  position: fixed;
  /* Выше быстрых ячеек и плашки «Ваш ход». */
  bottom: 180px;
  left: 50%;
  /* Пауза VTTG — 3100, интерфейс стола — от 3200. */
  z-index: 3150;
  display: flex;
  flex-direction: column;
  gap: 10px;
  /* По бокам на узком экране стоят панели стола. */
  width: min(360px, calc(100vw - 124px));
  max-height: 50vh;
  font-size: 13px;
  line-height: 1.3;
  color: var(--ui-text, #e5e7eb);
  transform: translateX(-50%);
}

/* Два класса: общие стили есть в каждом модуле, и у загруженного позже они перебили бы один. */
.qol-panel.qol-poll {
  padding: 12px 14px;
  background-color: var(--ui-bg, #18181b);
}

/* Внизу и посередине стоит перерыв, вверху — боссы: голосование уходит влево. */
body:has(.qol-break) .qol-poll {
  top: 50%;
  bottom: auto;
  left: 76px;
  width: min(360px, calc(50vw - 368px));
  transform: translateY(-50%);
}

/* Слева места нет: встаёт над перерывом. */
@media (width < 1200px) {
  body:has(.qol-break) .qol-poll {
    top: var(--qol-header-height);
    left: 50%;
    width: min(360px, calc(100vw - 124px));
    max-height: calc(30vh - var(--qol-header-height));
    transform: translateX(-50%);
  }
}

/* И над ним места нет: встают рядом, голосование слева, перерыв справа. */
@media (540px <= width < 1200px) and (height < 900px) {
  body:has(.qol-break) .qol-poll {
    left: 62px;
    width: calc(50vw - 68px);
    max-height: calc(100vh - var(--qol-header-height) - 10px);
    transform: none;
  }
}

/* На телефоне и узком планшете рядом тесно: экран делят пополам, голосование сверху. */
@media (width < 540px), (width < 760px) and (height >= 900px) {
  body:has(.qol-break) .qol-poll {
    max-height: calc((100vh - var(--qol-header-height) - 20px) / 2);
  }
}

/* Свёрнутый вопрос стоит там же. Стоит последним: правила выше той же точности. */
body .qol-panel.qol-poll--collapsed {
  display: inline-flex;
  width: max-content;
  height: auto;
  min-height: 34px;
  padding: 6px 14px;
  font-size: 13px;
  color: var(--ui-text, #e5e7eb);
  /* Кнопка в общих стилях без рамки, а плашке она нужна, как панели. */
  border: 1px solid var(--ui-border, #3f3f46);
  border-top: 2px solid var(--qol-accent);
  border-radius: 10px;
}

.qol-poll__head,
.qol-poll__foot {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
}

.qol-poll__head,
.qol-poll__foot {
  flex: none;
}

.qol-poll__head strong {
  min-width: 0;
  max-height: 25vh;
  overflow-y: auto;
  font-family: var(--qol-heading);
  font-size: 17px;
  font-weight: 400;
  overflow-wrap: anywhere;
}

/* Прокручиваются только варианты: вопрос и «Закончить» всегда на виду. */
.qol-poll__options {
  display: grid;
  gap: 6px;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0;
  margin: 0;
  list-style: none;
}

.qol-poll .qol-poll__option {
  box-sizing: border-box;
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 2px 8px;
  align-items: center;
  width: 100%;
  height: auto;
  min-height: 34px;
  padding: 6px 10px;
  color: var(--ui-text, #e5e7eb);
  text-align: left;
  overflow-wrap: anywhere;
  background-color: var(--ui-bg-elevated, #27272a);
  border-radius: 6px;
}

.qol-poll .qol-poll__option:hover:not(:disabled, div),
.qol-poll .qol-poll__finish:hover:not(:disabled) {
  background-color: var(--ui-bg-accented, #3f3f46);
}

/* Снаружи рамку обрезал бы край списка. */
.qol-button.qol-poll__option:focus-visible {
  outline-offset: -2px;
}

/* Точнее, чем .qol-button:hover: выбранное не гаснет под мышью. */
.qol-button.qol-poll__option[aria-pressed='true']:not(:disabled) {
  color: var(--qol-on-accent);
  background-color: var(--qol-accent);
}

.qol-poll__option--best {
  font-weight: 600;
  box-shadow: inset 0 0 0 2px var(--ui-success, #22c55e);
}

/* Сброс стилей приложения делает svg блоком, и значок встал бы над названием. */
.qol-poll__option .qol-icon {
  display: inline-block;
  vertical-align: -3px;
}

.qol-poll__count {
  font-variant-numeric: tabular-nums;
}

.qol-poll__names {
  grid-column: 1 / -1;
  font-size: 12px;
}

.qol-button.qol-poll__finish {
  height: 30px;
  padding: 0 12px;
  color: var(--ui-text, #e5e7eb);
  background-color: var(--ui-bg-elevated, #27272a);
}
</style>
