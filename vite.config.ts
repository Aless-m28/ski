import { defineConfig } from 'vitest/config';

// Alpine est heberge sur GitHub Pages sous https://aless-m28.github.io/ski/
export default defineConfig({
  base: '/ski/',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1600,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
