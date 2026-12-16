import { defineConfig } from '@playwright/test'

// The packaged-app checks of `npm run check:package`. They read dist/ and launch the built
// dist/win-unpacked/CHECKIFY.exe, so they run only after `npm run package`.
export default defineConfig({
  testDir: 'tests/packaged',
  testMatch: '**/*.spec.ts',
  timeout: 120_000,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: 'list',
  outputDir: 'test-results',
  use: { trace: 'retain-on-failure' }
})
