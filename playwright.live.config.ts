// Smoke-test a deployed site: LIVE_URL=https://… npx playwright test -c playwright.live.config.ts
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: 'multiplayer.spec.ts',
  timeout: 240_000,
  workers: 1,
  use: { baseURL: process.env.LIVE_URL, trace: 'retain-on-failure' },
});
