import {defineConfig} from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  expect: {timeout: 12_000},
  workers: 1,
  use: {baseURL: 'http://127.0.0.1:3101', channel:process.env.PLAYWRIGHT_CHANNEL, headless: true, trace: 'retain-on-failure'},
  webServer: {
    command: 'node scripts/browser-server.mjs',
    url: 'http://127.0.0.1:3101/healthz',
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
