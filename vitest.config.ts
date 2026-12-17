import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Ein gemeinsamer Testlauf für Kern, Module und Oberfläche.
// Server-Tests laufen in Node, Oberflächen-Tests (*.web.test.tsx) in jsdom.
export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    include: ['packages/*/test/**/*.test.{ts,tsx}', 'modules/*/test/**/*.test.{ts,tsx}', 'apps/*/test/**/*.test.{ts,tsx}'],
    environmentMatchGlobs: [['**/*.web.test.tsx', 'jsdom']],
    pool: 'forks',
    testTimeout: 20000
  }
});
