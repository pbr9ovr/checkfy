import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/smoke',
  testMatch: '**/*.spec.ts',
  timeout: 60_000,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: 'list',
  outputDir: 'test-results',
  use: { trace: 'retain-on-failure' }
})
