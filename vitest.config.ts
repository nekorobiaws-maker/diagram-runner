import { defineConfig } from 'vitest/config';

// core層（DOM非依存の純粋関数）のみを対象とするため environment は node で足りる
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
