import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import prettier from 'eslint-config-prettier/flat';
import vue from 'eslint-plugin-vue';
import globals from 'globals';
import ts from 'typescript-eslint';

/** Оформлением занимается Prettier, здесь только ошибки и единообразие. */
export default defineConfig(
  globalIgnores(['dist/', 'docs/dev/', 'vttg-report/']),
  js.configs.recommended,
  ts.configs.recommended,
  vue.configs['flat/recommended'],
  {
    files: ['**/*.vue'],
    languageOptions: { parserOptions: { parser: ts.parser } },
  },
  {
    files: ['src/**/*.{ts,vue}', 'tests/**/*.ts'],
    languageOptions: { globals: globals.browser },
    // Имена проверяет vue-tsc, он знает и типы.
    rules: { 'no-undef': 'off' },
  },
  {
    files: ['**/*.{js,mjs}', 'vitest.config.ts'],
    languageOptions: { globals: globals.node },
  },
  {
    // Сценарии выполняют часть кода на странице VTTG.
    files: ['tests/world/**/*.mjs'],
    languageOptions: { globals: globals.browser },
  },
  {
    // Состав параметров слота задаёт VTTG, нам важны только имена.
    files: ['src/shared/healthProbe.ts'],
    rules: { 'vue/require-prop-types': 'off' },
  },
  {
    rules: {
      // Плашка отряда меняет поля общего объекта, а сам объект не подменяет.
      'vue/no-mutating-props': ['error', { shallowOnly: true }],
    },
  },
  prettier,
);
