<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import type { SystemLanguage } from '../shared/vttg';

const props = defineProps<{
  /** Языки того, за кого говорят. */
  languages: readonly SystemLanguage[];
  /** Почему выбирать не из чего. */
  hint: string | null;
  selectedId: string | null;
  /** Недавно выбранные, свежие впереди. */
  recentIds: readonly string[];
  /** Поле ввода заблокировано запретами. */
  isDisabled?: boolean;
  onOpen: () => void;
  onPick: (languageId: string | null) => void;
}>();

/** Короткий список виден целиком: поиск и недавние в нём только мешают. */
const LONG_LIST = 8;
const EDGE = 8;
const MAX_HEIGHT = 380;
/** Полоса между кнопками кубиков и текстом поля, в ней помещается строка с языком. */
const GAP = 8;

const root = ref<HTMLElement | null>(null);
const toggle = ref<HTMLButtonElement | null>(null);
const list = ref<HTMLElement | null>(null);
const search = ref<HTMLInputElement | null>(null);
const isOpen = ref(false);
const query = ref('');
const listStyle = ref<Record<string, string>>({});
const badgeStyle = ref<Record<string, string>>({});

const selected = computed(() => props.languages.find(({ id }) => id === props.selectedId));
const isLong = computed(() => props.languages.length > LONG_LIST);
const needle = computed(() => query.value.trim().toLowerCase());

const groups = computed(() => {
  const { languages, recentIds } = props;
  if (needle.value) {
    const found = languages.filter(({ label }) => label.toLowerCase().includes(needle.value));
    return [{ title: '', languages: found }];
  }
  if (!isLong.value) return [{ title: '', languages }];
  const recent = recentIds.flatMap((id) => languages.find((it) => it.id === id) ?? []);
  return [
    ...(recent.length > 0 ? [{ title: 'Недавние', languages: recent }] : []),
    { title: 'Все', languages },
  ];
});
const isNothingFound = computed(() => needle.value !== '' && groups.value[0]!.languages.length === 0);

/** Разметку приложения модулям не обещают: без поля всё остаётся рядом с кнопкой. */
const findField = () => root.value?.closest<HTMLElement>('.chat-input-root') ?? null;
const findEditor = () => findField()?.querySelector<HTMLElement>('[contenteditable="true"]') ?? null;

function placeBadge(): void {
  const field = findField()?.getBoundingClientRect();
  const editor = findEditor();
  const anchor = root.value?.getBoundingClientRect();
  if (!field || !editor || !anchor) return;
  const start = editor.getBoundingClientRect().left + parseFloat(getComputedStyle(editor).paddingLeft || '0');
  badgeStyle.value = {
    top: `${field.top - GAP - anchor.top}px`,
    right: 'auto',
    bottom: 'auto',
    left: `${start - anchor.left}px`,
    maxWidth: `${field.right - start - EDGE}px`,
  };
}

function placeList(): void {
  const anchor = root.value!.getBoundingClientRect();
  const bottom = (findField() ?? root.value!).getBoundingClientRect().top - GAP;
  listStyle.value = {
    right: `${Math.max(EDGE, window.innerWidth - anchor.right)}px`,
    bottom: `${window.innerHeight - bottom}px`,
    maxHeight: `${Math.min(MAX_HEIGHT, bottom - EDGE)}px`,
  };
}

const listButtons = () => [...(list.value?.querySelectorAll('button') ?? [])];

async function open(): Promise<void> {
  if (props.isDisabled || isOpen.value) return;
  props.onOpen();
  query.value = '';
  placeList();
  isOpen.value = true;
  await nextTick();
  const current = list.value?.querySelector<HTMLElement>('[aria-pressed="true"]');
  (search.value ?? current ?? listButtons()[0])?.focus();
}

function close(): void {
  isOpen.value = false;
}

function pick(languageId: string | null): void {
  props.onPick(languageId);
  close();
  // Язык выбирают, чтобы сразу говорить: возвращаем в поле, в конец набранного.
  const editor = findEditor();
  (editor ?? toggle.value)?.focus();
  if (!editor) return;
  const selection = document.getSelection();
  selection?.selectAllChildren(editor);
  selection?.collapseToEnd();
}

function pickFirst(): void {
  const first = groups.value[0]?.languages[0];
  if (needle.value && first) pick(first.id);
}

function onListKey(event: KeyboardEvent): void {
  // Клавиши списка не должны доходить до сцены.
  event.stopPropagation();
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step) return;
  event.preventDefault();
  const buttons = listButtons();
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (index + step < 0) search.value?.focus();
  else buttons[Math.min(index + step, buttons.length - 1)]?.focus();
}

/** Фокус мог уйти из списка, а Escape всё равно должен закрыть его, а не дойти до сцены. */
function onEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  event.stopPropagation();
  close();
  toggle.value?.focus();
}

function onPointerDown({ target }: Event): void {
  const isInside = target instanceof Node && (list.value?.contains(target) || root.value?.contains(target));
  if (!isInside) close();
}

let observer: ResizeObserver | null = null;
watch(isOpen, (value) => {
  const change = value ? 'addEventListener' : 'removeEventListener';
  document[change]('pointerdown', onPointerDown, true);
  document[change]('keydown', onEscape as EventListener, true);
  window[change]('resize', close);
});
watch(() => props.isDisabled, close);
watch(selected, () => void nextTick(placeBadge));
onMounted(() => {
  placeBadge();
  const field = findField();
  if (!field || typeof ResizeObserver === 'undefined') return;
  observer = new ResizeObserver(placeBadge);
  observer.observe(field);
});
onBeforeUnmount(() => {
  observer?.disconnect();
  document.removeEventListener('pointerdown', onPointerDown, true);
  document.removeEventListener('keydown', onEscape, true);
  window.removeEventListener('resize', close);
});
</script>

<template>
  <div v-if="languages.length > 0 || hint" ref="root" class="tongues">
    <div v-if="selected" class="tongues__badge" :style="badgeStyle">
      <button
        type="button"
        class="tongues__current"
        :disabled="isDisabled"
        title="Выбрать другой язык"
        @click="open"
      >
        Язык: {{ selected.label }}
      </button>
      <button
        type="button"
        class="tongues__reset"
        title="Вернуться к обычной речи"
        aria-label="Вернуться к обычной речи"
        @click="pick(null)"
      >
        ✕
      </button>
    </div>

    <button
      ref="toggle"
      type="button"
      class="tongues__toggle"
      :class="{ 'tongues__toggle--active': selected }"
      :disabled="isDisabled"
      :title="hint ?? 'На каком языке говорить'"
      aria-label="На каком языке говорить"
      aria-haspopup="dialog"
      :aria-expanded="isOpen"
      @click="isOpen ? close() : open()"
    >
      <svg
        viewBox="0 0 24 24"
        width="18"
        height="18"
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M9 6.371c0 4.418-2.239 6.629-5 6.629" />
        <path d="M4 6.371h7" />
        <path d="M5 9c0 2.144 2.252 3.908 6 4" />
        <path d="M12 20l4-9l4 9" />
        <path d="M19.1 18h-6.2" />
        <path d="M6.694 3l.793.582" />
      </svg>
    </button>

    <Teleport to="body">
      <div
        v-if="isOpen"
        ref="list"
        class="qol-panel tongues-list"
        role="dialog"
        aria-label="На каком языке говорить"
        :style="listStyle"
        @keydown="onListKey"
      >
        <input
          v-if="isLong"
          ref="search"
          v-model="query"
          class="qol-input tongues-list__search"
          type="text"
          placeholder="Найти язык"
          aria-label="Найти язык"
          @keydown.enter.prevent="pickFirst"
        />
        <div class="tongues-list__scroll">
          <button
            v-if="!needle"
            type="button"
            class="tongues-list__item"
            :aria-pressed="!selected"
            @click="pick(null)"
          >
            Обычная речь
          </button>
          <template v-for="group in groups" :key="group.title">
            <div v-if="group.title && group.languages.length > 0" class="tongues-list__title">
              {{ group.title }}
            </div>
            <button
              v-for="{ id, label } in group.languages"
              :key="id"
              type="button"
              class="tongues-list__item"
              :aria-pressed="id === selected?.id"
              @click="pick(id)"
            >
              {{ label }}
            </button>
          </template>
          <div v-if="isNothingFound" class="tongues-list__note">Такого языка нет</div>
          <div v-if="hint" class="tongues-list__note">{{ hint }}</div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style>
.tongues {
  position: relative;
}

.tongues__toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  color: var(--ui-text-muted, #a1a1aa);
  cursor: pointer;
  background: transparent;
  border: none;
  border-radius: 6px;
}

.tongues__toggle:hover:not(:disabled) {
  color: var(--ui-text, #e5e7eb);
  background-color: var(--ui-bg-elevated, #27272a);
}

.tongues__toggle--active,
.tongues__toggle--active:hover:not(:disabled) {
  color: var(--qol-accent);
  background-color: color-mix(in srgb, var(--qol-accent) 16%, transparent);
}

.tongues__toggle:disabled {
  cursor: default;
  opacity: 0.4;
}

.tongues__toggle:focus-visible,
.tongues__badge button:focus-visible,
.tongues-list__item:focus-visible {
  outline: 2px solid var(--ui-primary, #3b82f6);
  outline-offset: -2px;
}

.tongues__badge {
  position: absolute;
  right: 0;
  bottom: 100%;
  z-index: 1;
  display: flex;
  width: max-content;
  max-width: 240px;
  height: 16px;
  font-size: 11px;
  line-height: 16px;
  color: var(--qol-accent);
}

.tongues__badge button {
  padding: 0;
  font: inherit;
  color: inherit;
  cursor: pointer;
  background: transparent;
  border: none;
}

.tongues__current {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tongues__badge .tongues__reset {
  flex: none;
  width: 24px;
}

.tongues__badge button:hover:not(:disabled) {
  color: var(--ui-text, #e5e7eb);
}

/* Выше открытой панели чата (4850), сообщения не просвечивают. */
.tongues-list {
  position: fixed;
  z-index: 5000;
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 250px;
  max-width: calc(100vw - 16px);
  font-size: 13px;
  line-height: 1.3;
  color: var(--ui-text, #e5e7eb);
  background-color: var(--ui-bg, #18181b);
}

.tongues-list__search {
  flex: none;
  width: 100%;
}

.tongues-list__scroll {
  min-height: 0;
  overflow-y: auto;
}

.tongues-list__title {
  padding: 8px 8px 2px;
  font-size: 11px;
  color: var(--ui-text-muted, #a1a1aa);
}

.tongues-list__item {
  display: flex;
  justify-content: space-between;
  width: 100%;
  padding: 6px 8px;
  font: inherit;
  color: inherit;
  text-align: left;
  cursor: pointer;
  background: transparent;
  border: none;
  border-radius: 6px;
}

.tongues-list__item:hover {
  background-color: var(--ui-bg-elevated, #27272a);
}

.tongues-list__item[aria-pressed='true'] {
  color: var(--qol-accent);
}

.tongues-list__item[aria-pressed='true']::after {
  content: '✓';
}

.tongues-list__note {
  padding: 6px 8px;
  color: var(--ui-text-muted, #a1a1aa);
}
</style>
