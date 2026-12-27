import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [vue()],
  // Рядом могут лежать другие рабочие копии репозитория со своими тестами.
  test: { include: ['tests/**/*.test.{ts,mjs}'] },
});
