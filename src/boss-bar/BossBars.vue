<script setup lang="ts">
import { computed, type ComputedRef, nextTick, ref, type ShallowRef, useTemplateRef } from 'vue';

import type { TokenTarget } from '../shared/vttg';
import { fillWidth } from '../shared/fraction';
import AppIcon from '../shared/AppIcon.vue';
import { describeHealth } from './health';
import { type Boss, NAME_LIMIT } from './bosses';
import type { BossFrame } from './look';

const props = defineProps<{
  bosses: ComputedRef<Boss[]>;
  /** Класс размера. */
  size: Readonly<ShallowRef<string>>;
  /** Цвет полосы, `null` — как у токена. */
  color: Readonly<ShallowRef<string | null>>;
  /** Рисунок полосы: `background-image`. */
  fill: Readonly<ShallowRef<string>>;
  frame: Readonly<ShallowRef<BossFrame>>;
  isGM: () => boolean;
  configure: () => void;
  rename: (target: TokenTarget, name: string) => Promise<unknown>;
  remove: (target: TokenTarget) => Promise<unknown>;
}>();

/** Игрок видит босса, только пока видит здоровье его токена. */
const visibleBosses = computed(() =>
  props.bosses.value.filter(({ reading }) => props.isGM() || reading?.resource),
);

const editedId = ref<string | null>(null);
const draft = ref('');
const error = ref<string | null>(null);
const inputs = useTemplateRef<HTMLInputElement[]>('inputs');
const names = useTemplateRef<HTMLButtonElement[]>('names');

/** Величину здоровья игроку не показывают: только слово. */
const isWordOnly = ({ mode, canSeeNumbers }: NonNullable<Boss['reading']>): boolean =>
  mode === 'text' && !canSeeNumbers;

async function startRenaming({ target, name, reading }: Boss): Promise<void> {
  draft.value = name || reading?.entityName || '';
  editedId.value = target.id;
  await nextTick();
  inputs.value?.[0]?.focus();
  inputs.value?.[0]?.select();
}

/** Закрывает поле с клавиатуры: фокус возвращается на кнопку, с которой начали. */
async function stopRenaming({ target }: Boss): Promise<void> {
  editedId.value = null;
  await nextTick();
  names.value?.find(({ dataset }) => dataset.bossId === target.id)?.focus();
}

async function run(action: Promise<unknown>): Promise<void> {
  error.value = null;
  try {
    await action;
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : 'Не удалось сохранить';
  }
}

/** Только по Enter: щелчок мимо не должен случайно открыть игрокам имя. */
function finishRenaming(boss: Boss): void {
  const { target, name } = boss;
  if (editedId.value !== target.id) return;

  void stopRenaming(boss);
  const newName = draft.value.trim();
  if (newName !== name) void run(props.rename(target, newName));
}
</script>

<template>
  <section
    v-for="boss in visibleBosses"
    :key="boss.target.id"
    class="qol-panel qol-boss"
    :class="[size.value, frame.value.className, { 'qol-boss--passive': !isGM() }]"
    :style="{ backgroundImage: frame.value.image }"
    :aria-label="`Босс: ${boss.name || 'без имени'}`"
    @pointerdown.stop
    @mousedown.stop
    @wheel.stop
  >
    <header class="qol-boss__head">
      <input
        v-if="isGM() && editedId === boss.target.id"
        ref="inputs"
        v-model="draft"
        class="qol-input"
        aria-label="Имя босса для игроков"
        aria-describedby="qol-boss-rename-hint"
        :maxlength="NAME_LIMIT"
        @keydown.stop
        @keydown.enter.prevent="finishRenaming(boss)"
        @keydown.esc="stopRenaming(boss)"
        @blur="editedId = null"
      />
      <template v-else-if="isGM()">
        <button
          ref="names"
          class="qol-button qol-boss__name"
          type="button"
          :data-boss-id="boss.target.id"
          title="Задать имя, которое увидят игроки"
          @click="startRenaming(boss)"
        >
          <span class="qol-boss__text">{{ boss.name || boss.reading?.entityName || 'Босс' }}</span>
          <AppIcon name="pencil" />
        </button>
        <span v-if="!boss.name" class="qol-muted qol-boss__note">игроки видят «Босс»</span>
        <button
          class="qol-button qol-boss__gear"
          type="button"
          title="Настроить вид"
          aria-label="Настроить вид босс-бара"
          @click="configure"
        >
          <AppIcon name="gear" />
        </button>
        <button
          class="qol-button"
          type="button"
          title="Убрать босс-бар"
          aria-label="Убрать босс-бар"
          @click="run(remove(boss.target))"
        >
          <AppIcon name="crownOff" />
        </button>
      </template>
      <span v-else class="qol-boss__name qol-boss__text">{{ boss.name || 'Босс' }}</span>
    </header>
    <p
      v-if="isGM() && editedId === boss.target.id"
      id="qol-boss-rename-hint"
      class="qol-boss__hint"
    >
      Enter — показать игрокам, Esc — отменить
    </p>

    <p v-if="!boss.reading?.resource && isGM()" class="qol-boss__hint">
      Здоровья не видно: оно скрыто в настройках токена, токен на другом этаже или система его не
      отдаёт
    </p>
    <p v-else-if="boss.reading && isWordOnly(boss.reading)" class="qol-boss__state">
      {{ boss.reading.stateLabel }}
    </p>
    <p v-if="isGM() && boss.reading?.resource?.otherName" class="qol-boss__hint">
      Система не отметила здоровье. На полосе — «{{ boss.reading.resource.otherName }}»
    </p>
    <div
      v-if="boss.reading?.resource && !isWordOnly(boss.reading)"
      class="qol-track qol-boss__track"
      role="meter"
      :aria-label="boss.reading.resource.otherName ?? 'Здоровье'"
      aria-valuemin="0"
      aria-valuemax="100"
      v-bind="describeHealth(boss.reading)"
    >
      <!-- След удара: догоняет полосу с задержкой. -->
      <div
        class="qol-boss__trail"
        :style="{ width: fillWidth(boss.reading.resource.current, 0, boss.reading.resource.max) }"
      />
      <div
        class="qol-fill qol-boss__fill"
        :style="{
          width: fillWidth(boss.reading.resource.current, 0, boss.reading.resource.max),
          backgroundImage: fill.value,
          backgroundColor: color.value ?? boss.reading.resource.color ?? 'var(--ui-error, #dc2626)',
        }"
      />
      <span v-if="boss.reading.canSeeNumbers" class="qol-boss__numbers">
        {{ boss.reading.resource.current }} / {{ boss.reading.resource.max }}
        <template v-if="boss.reading.resource.temp > 0">
          (+{{ boss.reading.resource.temp }})
        </template>
      </span>
    </div>
  </section>
  <p v-if="error" class="qol-panel qol-boss__error" role="alert">
    {{ error }}
    <button class="qol-button" type="button" aria-label="Закрыть сообщение" @click="error = null">
      <AppIcon name="close" />
    </button>
  </p>
</template>

<style scoped>
.qol-boss {
  width: 100%;
  text-align: center;
}

/* Игроку здесь нечего нажимать: щелчки проходят на карту. */
.qol-boss--passive {
  pointer-events: none;
}

.qol-boss__head {
  display: flex;
  gap: 4px;
  align-items: center;
  justify-content: center;
  min-height: 28px;
}

.qol-boss__name {
  gap: 4px;
  min-width: 0;
  font-family: var(--qol-heading);
  font-size: 18px;
  font-weight: 400;
  color: var(--ui-text-highlighted, #fff);
  white-space: nowrap;
}

.qol-boss__text {
  overflow: hidden;
  text-overflow: ellipsis;
}

/* На телефоне пояснение уходит под имя, чтобы не отнимать у него место. */
@media (width < 760px) {
  .qol-boss__head {
    flex-wrap: wrap;
  }

  /* Место под шестерёнку и крестик, они есть только у мастера. */
  .qol-button.qol-boss__name {
    max-width: calc(100% - 68px);
  }

  .qol-boss__note {
    order: 1;
    width: 100%;
  }
}

/* Пальцу кнопки нужны крупнее, и места под них больше. */
@media (width < 760px) and (pointer: coarse) {
  .qol-button.qol-boss__name {
    max-width: calc(100% - 76px);
  }
}

.qol-boss__track {
  position: relative;
  height: 20px;
  border: 1px solid var(--ui-border-accented, #52525b);
  border-radius: 6px;
}

/* Деления на четверти поверх полосы. */
.qol-boss__track::after {
  position: absolute;
  inset: 0;
  content: '';
  background: repeating-linear-gradient(
    90deg,
    transparent 0 calc(25% - 1px),
    rgb(0 0 0 / 45%) calc(25% - 1px) 25%
  );
}

.qol-boss__fill {
  position: relative;
}

.qol-boss__trail {
  position: absolute;
  inset: 0 auto 0 0;
  background-color: rgb(255 255 255 / 75%);
  transition: width 0.6s ease 0.4s;
}

@media (prefers-reduced-motion: reduce) {
  .qol-boss__trail {
    transition: none;
  }
}

.qol-boss__numbers {
  /* Мягкая тень под числами: без неё белое на жёлтой или зелёной полосе не видно. */
  --shade: rgb(0 0 0 / 62%);

  position: absolute;
  top: 0;
  left: 50%;
  z-index: 1;
  padding: 0 3em;
  font-size: 12px;
  font-weight: 600;
  line-height: 18px;
  color: #fff;
  white-space: nowrap;
  text-shadow: 0 1px 2px #000;
  background: linear-gradient(
    90deg,
    transparent,
    var(--shade) 2.6em calc(100% - 2.6em),
    transparent
  );
  transform: translateX(-50%);
}

.qol-boss__state,
.qol-boss__hint {
  margin: 0;
}

.qol-boss__state {
  font-size: 15px;
  font-weight: 600;
}

/*
 * Шире слоя: он выравнивает по центру, поэтому полоса выступает в обе стороны поровну.
 * 740px — место под открытую боковую панель VTTG с обеих сторон. Уже обычной не становится.
 */
.qol-boss--large {
  width: clamp(min(480px, 100vw - 160px), 100vw - 740px, 720px);
}

.qol-boss--large .qol-boss__name {
  height: auto;
  font-size: 26px;
}

.qol-boss--large .qol-boss__track {
  height: 30px;
}

.qol-boss--large .qol-boss__numbers {
  font-size: 16px;
  line-height: 28px;
}

.qol-boss--large .qol-boss__state {
  font-size: 20px;
}

.qol-boss--compact {
  width: min(320px, 100%);
  padding: 4px 8px;
}

.qol-boss--compact .qol-boss__head {
  min-height: 24px;
}

.qol-boss--compact .qol-boss__name {
  font-size: 14px;
}

.qol-boss--compact .qol-boss__track {
  height: 14px;
}

.qol-boss--compact .qol-boss__numbers {
  font-size: 10px;
  line-height: 12px;
}

.qol-boss--compact .qol-boss__state {
  font-size: 13px;
}

/* Тень вместо подложки, чтобы текст читался на светлой карте. */
.qol-boss--bare {
  text-shadow:
    0 0 6px #000,
    0 1px 2px #000;
  background: none;
  border-color: transparent;
}

.qol-boss--metal {
  background: linear-gradient(#6d7178, #3b3e44 45%, #54585f);
  border: 2px solid #8d929b;
  box-shadow: inset 0 0 0 2px #2a2c30;
}

.qol-boss--wood {
  background-color: #8a5a33;
  border: 2px solid #2b1a0e;
}

/* Цвета темы на своей подложке или прямо на карте могут потеряться, поэтому текст всегда белый. */
:is(.qol-boss--bare, .qol-boss--metal, .qol-boss--wood)
  :is(.qol-boss__name, .qol-boss__note, .qol-boss__state, .qol-boss__hint, .qol-button) {
  color: #fff;
  text-shadow:
    0 1px 3px #000,
    0 0 2px #000;
}

.qol-boss__error {
  margin: 0;
  color: var(--ui-error, #f87171);
}
</style>
