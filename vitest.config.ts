import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Ein gemeinsamer Testlauf für Kern, Module und Oberfläche.
// Server-Tests laufen in Node; Oberflächen-Tests (*.web.test.tsx) wählen jsdom per Kopfkommentar.
export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    include: ['packages/*/test/**/*.test.{ts,tsx}', 'modules/*/test/**/*.test.{ts,tsx}', 'apps/*/test/**/*.test.{ts,tsx}'],
    pool: 'forks',
    testTimeout: 20000
  }
});
