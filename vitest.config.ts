import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'asset-pipeline/node/**/*.test.ts'],
    environment: 'node',
  },
});
