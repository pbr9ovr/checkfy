import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// Testing Library only auto-cleans when vitest globals are on, so clean up explicitly.
// `Window.checkfy` is declared non-optional (src/renderer/global.d.ts), hence the cast to delete it.
afterEach(() => {
  cleanup()
  delete (window as any).checkfy
})
