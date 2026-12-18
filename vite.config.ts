import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // Heavy seeded simulations and puzzle searches can contend on low-core runners.
    testTimeout: 30_000,
  },
});
