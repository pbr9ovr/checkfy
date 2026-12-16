import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import { appIconPlugin } from './config/app-icon'
import { cspPlugin } from './config/csp'

export default defineConfig({
  main: {
    plugins: [appIconPlugin()]
  },
  preload: {},
  renderer: {
    plugins: [react(), cspPlugin()],
    envPrefix: ['RENDERER_VITE_']
  }
})
