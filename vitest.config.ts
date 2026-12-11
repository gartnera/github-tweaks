import { defineConfig } from 'vitest/config';

// Kept apart from vite.config.ts so the userscript plugin stays out of test runs.
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
  },
});
