import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 180_000,
  fullyParallel: false,
  workers: 1, // timer-based specs (rush dice, turn timer) need a quiet machine
  use: { baseURL: 'http://localhost:5173', trace: 'retain-on-failure' },
  webServer: [
    { command: 'pnpm --filter @hexstead/server start', url: 'http://localhost:8787/health', reuseExistingServer: true },
    { command: 'pnpm --filter @hexstead/web dev', url: 'http://localhost:5173', reuseExistingServer: true },
  ],
});
