import type { Component } from 'vue';

import type { Feature } from './shared/featureRunner';
import type { SettingValue } from './shared/vttg';
import { addSelected } from './add-selected';
import { attach } from './attach';
import { blood } from './blood';
import { bossBar } from './boss-bar';
import BossSample from './boss-bar/BossSample.vue';
import { chatToJournal } from './chat-to-journal';
import { gather } from './gather';
import { ghosts } from './ghosts';
import { poll } from './poll';
import { randomPick } from './random-pick';
import { readyCheck } from './ready-check';
import { reminder } from './reminder';
import { removeDefeated } from './remove-defeated';
import { squad } from './squad';
import { title } from './title';
import TitleSample from './title/TitleSample.vue';
import { tongues } from './tongues';
import { turnOrigin } from './turn-origin';
import { turnRing } from './turn-ring';
import RingSample from './turn-ring/RingSample.vue';

/** Значения настроек по ключам из module.json. */
export type SettingValues = Readonly<Record<string, SettingValue | undefined>>;

/** Функция в окне настроек. Родное окно VTTG берёт описания из module.json. */
export interface FeatureEntry {
  feature: Feature;
  /** Чем её вызвать: команда, клавиша или место в интерфейсе. */
  calls: readonly string[];
  about: string;
  /** Подробности за значком «i». */
  hint: string;
  /** Ключи её настроек. */
  fields?: readonly string[];
  /** Живой образец оформления. Получает `values`. */
  sample?: Component<{ values: SettingValues }>;
}

/** Подраздел с общим переключателем. */
export interface Group {
  /** Ключ переключателя в module.json. */
  key: string;
  title: string;
  entries: readonly FeatureEntry[];
}

/** Вкладка окна настроек. */
export interface Section {
  key: string;
  title: string;
  groups: readonly Group[];
}

/** Все функции модуля. Порядок здесь — порядок запуска и порядок в окне настроек. */
export const sections: readonly Section[] = [
  {
    key: 'table',
    title: 'Бытовая магия',
    groups: [
      {
        key: 'group-everyone',
        title: 'Всем за столом',
        entries: [
          {
            feature: title,
            calls: ['/титр', '/title'],
            about: 'Крупная надпись у всех поверх сцены.',
            hint: 'Например: /титр Три дня спустя. До 120 знаков, текст остаётся в чате. Закрепить титр можно кнопкой на нём самом. Оформление действует и на надписи перерыва.',
            fields: ['title-font', 'title-size', 'title-color', 'title-background', 'title-time'],
            sample: TitleSample,
          },
          {
            feature: poll,
            calls: ['/выбор', '/vote'],
            about: 'Вопрос с кнопками у всех, итог — в чат.',
            hint: 'Знак @ отделяет вопрос, а * — варианты: /выбор У моста: кого видит дозор? @ *Тролль *Великан *Дракон. Без вариантов будут «Да» и «Нет».',
          },
          {
            feature: readyCheck,
            calls: ['Кнопка с чашкой'],
            about: 'Пауза всего мира и отметки, кто отошёл.',
            hint: 'Можно запустить отсчёт на 5, 10 или 15 минут. С концом перерыва пауза снимается.',
          },
        ],
      },
      {
        key: 'group-chat',
        title: 'Чат',
        entries: [
          {
            feature: tongues,
            calls: ['/язык', '/lang'],
            about: 'Речь понимают только те, кто знает язык.',
            hint: 'Язык выбирают значком у поля чата. Остальные видят случайные руны, по повторам их не разгадать. Языки персонажей модуль берёт у игровой системы.',
            fields: ['languages'],
          },
          {
            feature: chatToJournal,
            calls: ['Значок у сообщения'],
            about: 'Сохраняет сообщение в личный журнал.',
            hint: 'Запись «Из чата» скрыта от других игроков, но мастер её видит. На каждый день в ней своя страница.',
          },
        ],
      },
      {
        key: 'group-tokens',
        title: 'Токены',
        entries: [
          {
            feature: gather,
            calls: ['ПКМ по карте'],
            about: 'Выделенные токены сходятся в одно место.',
            hint: 'Токены сами доходят до ближайших свободных клеток. Стены не мешают, Ctrl+Z такой перенос не отменяет.',
          },
          {
            feature: attach,
            calls: ['ПКМ по токену'],
            about: 'Выделенные токены едут следом за этим.',
            hint: 'Отцепить: «Открепить» в меню самого токена. У мастера должна быть открыта та же сцена.',
          },
          {
            feature: randomPick,
            calls: ['ПКМ по токену'],
            about: 'Выбирает один из выделенных.',
            hint: 'На кого бросится чудовище, кто наступил на ловушку. Ответ видит только мастер.',
          },
        ],
      },
    ],
  },
  {
    key: 'combat',
    title: 'Боевая магия',
    groups: [
      {
        key: 'group-turn',
        title: 'Ход и очередь',
        entries: [
          {
            feature: turnRing,
            calls: ['Автоматически'],
            about: 'Яркое — кто ходит, бледное — кто следующий.',
            hint: 'Игрок получает уведомление, что он следующий.',
            fields: ['turn-ring-shape', 'turn-ring-color', 'turn-ring-width'],
            sample: RingSample,
          },
          {
            feature: turnOrigin,
            calls: ['Автоматически'],
            about: 'Где токен прошёл за этот ход и сколько.',
            hint: 'VTTG показывает клетки, только пока вы тащите токен. Здесь они остаются до конца хода, их видят все, а расстояние копится: «25 / 30 фт». Зелёные до скорости, жёлтые с «Рывком», красные дальше. Вернули токен за 5 секунд — переход не считается. Путь чудовищ видит только мастер.',
          },
          {
            feature: reminder,
            calls: ['ПКМ по токену'],
            about: 'Сработает в начале хода этого участника.',
            hint: 'Можно отложить на несколько раундов. Мастер ставит напоминания всем, игрок — только себе.',
          },
        ],
      },
      {
        key: 'group-fighters',
        title: 'Участники',
        entries: [
          {
            feature: squad,
            calls: ['ПКМ по существу'],
            about: 'Ставит на карту сразу несколько копий.',
            hint: 'В списке «Существа» нажмите «Поставить отряд» и щёлкните по карте. Копии встанут врассыпную, у каждой свой номер, а хиты бросаются по формуле из листа. Отряд можно скрыть от игроков и сразу добавить в бой.',
          },
          {
            feature: addSelected,
            calls: ['B', 'ПКМ по токену'],
            about: 'Добавляет выделенных в бой.',
            hint: 'Если боя ещё нет, сначала начинает его.',
          },
          {
            feature: removeDefeated,
            calls: ['Кнопка с черепом'],
            about: 'Убирает существ без здоровья.',
            hint: 'Число на кнопке — сколько их. Персонажей игроков не трогает. В настройках можно убирать и токены со сцены: насовсем, Ctrl+Z их не вернёт.',
            fields: ['remove-defeated-from'],
          },
        ],
      },
      {
        key: 'group-scene',
        title: 'На сцене',
        entries: [
          {
            feature: bossBar,
            calls: ['ПКМ по токену'],
            about: 'Крупная полоса здоровья вверху сцены.',
            hint: 'Игроки видят «Босс», пока мастер не откроет имя. Числа видят только мастер и те, кто управляет токеном.',
            fields: ['boss-bar-size', 'boss-bar-color', 'boss-bar-fill', 'boss-bar-frame'],
            sample: BossSample,
          },
          {
            feature: blood,
            calls: ['Автоматически'],
            about: 'Остаются от ударов по тяжело раненым.',
            hint: 'Пятно появляется, если после удара осталось меньше половины здоровья. Стереть все: кнопка с каплей слева.',
          },
          {
            feature: ghosts,
            calls: ['Автоматически'],
            about: 'Там, где враг скрылся с глаз игрока.',
            hint: 'На сцене должно быть включено зрение игроков. Призрак гаснет через два раунда, вне боя через минуту.',
          },
        ],
      },
    ],
  },
];

export const listEntries = ({ groups }: Section): readonly FeatureEntry[] =>
  groups.flatMap(({ entries }) => entries);

export const listGroups = (): readonly Group[] => sections.flatMap(({ groups }) => groups);
