import { defineConfig } from '@playwright/test';

// SERVER_PORT / WEB_PORT (defaults 8787 / 5173) let a second copy run beside the first.
const serverPort = process.env.SERVER_PORT || '8787';
const webPort = process.env.WEB_PORT || '5173';

export default defineConfig({
  testDir: './e2e',
  timeout: 180_000,
  fullyParallel: false,
  workers: 1, // timer-based specs (rush dice, turn timer) need a quiet machine
  use: { baseURL: `http://localhost:${webPort}`, trace: 'retain-on-failure' },
  webServer: [
    { command: `PORT=${serverPort} pnpm --filter @hexstead/server start`, url: `http://localhost:${serverPort}/health`, reuseExistingServer: true },
    { command: `SERVER_PORT=${serverPort} WEB_PORT=${webPort} pnpm --filter @hexstead/web dev`, url: `http://localhost:${webPort}`, reuseExistingServer: true },
  ],
});
