import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Testes de apps/web usam JSX e jsdom (declarado em cada arquivo com @vitest-environment).
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    include: ['apps/*/test/**/*.test.{ts,tsx}', 'packages/*/test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 20000,
    hookTimeout: 30000,
  },
});
