import { defineConfig } from 'vitest/config'

// The built-bundle check: it rebuilds out/ with sentinel credentials, so it has its own config and stays out
// of `npm test`.
export default defineConfig({
  test: {
    name: 'bundle',
    environment: 'node',
    include: ['scripts/checks/**/*.check.ts'],
    testTimeout: 60_000,
    hookTimeout: 300_000
  }
})
