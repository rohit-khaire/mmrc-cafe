import { defineConfig } from '@playwright/test';

// Uses the Edge that is already on Windows. Set E2E_BROWSER=chrome to use Chrome.
const channel = process.env.E2E_BROWSER ?? 'msedge';

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  workers: 2, // more only slows it down: the accessibility scan keeps a processor core busy
  timeout: 60_000,
  expect: { timeout: 7_000 },
  reporter: 'list',
  use: { channel, locale: 'en-IN', timezoneId: 'Asia/Kolkata', actionTimeout: 7_000, screenshot: 'only-on-failure' },
  projects: [
    { name: 'phone', use: { viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
    { name: 'laptop', use: { viewport: { width: 1366, height: 768 } } },
  ],
});
