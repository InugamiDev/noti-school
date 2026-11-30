// intent: separate config so `playwright test` in apps/web (mocked suite) never picks up live specs.
// The live suite needs an explicit acknowledgement and an accounts file outside the repository.
import { defineConfig } from '@playwright/test';
import { readFileSync } from 'node:fs';

if (process.env.LIVE_ACK !== 'qa-accounts' || !process.env.LIVE_ACCOUNTS) {
  throw new Error('Live suite: set LIVE_ACK=qa-accounts and LIVE_ACCOUNTS=/private/path/live-accounts.json');
}
const { baseURL } = JSON.parse(readFileSync(process.env.LIVE_ACCOUNTS, 'utf8')) as { baseURL: string };

export default defineConfig({
  testDir: '../../tests/live',
  testMatch: '**/*.live.ts',
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  outputDir: '../../tests/live/artifacts',
  use: { baseURL, headless: true, screenshot: 'only-on-failure', trace: 'retain-on-failure' },
});
