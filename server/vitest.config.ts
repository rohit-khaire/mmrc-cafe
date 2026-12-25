import { defineConfig } from 'vitest/config';

// Every test file gets its own database (see test/helpers.ts), so files can run in parallel.
export default defineConfig({
  test: { testTimeout: 30_000, hookTimeout: 60_000, maxWorkers: 4 },
});
