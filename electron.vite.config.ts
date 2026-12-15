import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import { cspPlugin } from './config/csp'

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    plugins: [react(), cspPlugin()],
    envPrefix: ['RENDERER_VITE_']
  }
})
