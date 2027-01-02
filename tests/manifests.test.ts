import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { bossLook } from '../src/boss-bar/look';
import { REMOVE_FROM } from '../src/remove-defeated';
import { listEntries, listGroups, sections } from '../src/sections';
import { titleLook } from '../src/shared/caption/look';
import { ringLook } from '../src/turn-ring/look';

interface Manifest {
  id: string;
  name: string;
  version: string;
  description?: string;
  download: string;
  manifest: string;
  apiVersion?: number;
  compatibleSystems?: string[];
  settings?: Array<{
    key: string;
    label: string;
    type: string;
    default?: unknown;
    options?: Array<{ value: string; label: string }>;
    scope?: string;
    playerReadable?: boolean;
  }>;
}

const readText = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const manifest = JSON.parse(readText('module.json')) as Manifest;

// Правила реестра: https://github.com/TTG-Club/vttg-module-registry
describe('module.json', () => {
  it('проходит проверки реестра', () => {
    expect(manifest.id).toMatch(/^[a-z0-9][a-z0-9_-]{0,63}$/);
    expect(manifest.name.length).toBeGreaterThan(0);
    expect(manifest.name.length).toBeLessThanOrEqual(150);
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/);
    expect(manifest.description).toBeTruthy();
  });

  it('архив и манифест лежат в одном репозитории', () => {
    const repository = (url: string) => new URL(url).pathname.split('/').slice(1, 3).join('/');
    expect(repository(manifest.download)).toBe(repository(manifest.manifest));
    expect(manifest.manifest.endsWith(`/main/module.json`)).toBe(true);
  });

  it('ссылка на архив ведёт на релиз этой же версии', () => {
    const { id, version, download } = manifest;
    expect(download.endsWith(`/releases/download/v${version}/${id}.zip`)).toBe(true);
  });

  it('id одинаков в манифесте и коде', () => {
    expect(readText('src/main.ts')).toContain(`VTTModules.register('${manifest.id}'`);
  });

  it('использует API версии 2 и не привязан к системе', () => {
    expect(manifest.apiVersion).toBe(2);
    expect(manifest.compatibleSystems ?? []).toEqual([]);
  });
});

describe('настройки «Гримуара мастера»', () => {
  const settings = manifest.settings ?? [];
  const entries = sections.flatMap(listEntries);
  /** Модуль хранит в них данные, в окне настроек их нет. */
  const SERVICE_KEYS = [
    'listeners',
    'masters',
    'pinned-title',
    'break',
    'break-countdown',
    'my-reminders',
  ];

  it('переключатели — это подразделы и функции, каждая один раз', () => {
    const switches = settings.filter(({ type }) => type === 'boolean').map(({ key }) => key);
    const known = [...listGroups(), ...entries.map(({ feature }) => feature)].map(({ key }) => key);
    expect(switches.sort()).toEqual(known.sort());
  });

  it('у каждой остальной настройки есть ровно одна функция', () => {
    const fields = settings.filter(({ type }) => type !== 'boolean').map(({ key }) => key);
    const known = [...SERVICE_KEYS, ...entries.flatMap((it) => it.fields ?? [])];
    expect(fields.sort()).toEqual(known.sort());
  });

  it('каждая функция описана в docs/features.md под своим названием', () => {
    const headings = [...readText('docs/features.md').matchAll(/^### (.+)$/gm)].map((it) => it[1]);
    const names = new Map(settings.map((it) => [it.key, it.label]));
    expect(headings).toEqual(entries.map(({ feature }) => names.get(feature.key)));
  });

  it('игроки видят все настройки мира', () => {
    // Без playerReadable игрок не узнает, что функция включена.
    const hidden = settings.filter((it) => it.scope === 'world' && !it.playerReadable);
    expect(hidden).toEqual([]);
    expect(settings.filter((it) => it.scope !== 'world').map(({ key }) => key)).toEqual([
      'my-reminders',
    ]);
  });

  it('варианты списков совпадают с кодом', () => {
    const look = {
      ...titleLook,
      ...ringLook,
      ...bossLook,
      'remove-defeated-from': REMOVE_FROM,
    };
    const choices = settings.filter(({ type }) => type === 'select');
    expect(
      Object.fromEntries(choices.map(({ key, options }) => [key, options?.map((it) => it.value)])),
    ).toEqual(Object.fromEntries(Object.entries(look).map(([key, it]) => [key, Object.keys(it)])));
    // Код и кнопка «Как было» считают вариантом по умолчанию первый.
    for (const it of choices) expect(it.default).toBe(it.options?.[0]?.value);
  });
});
