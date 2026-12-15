import type { CheckfyBridge } from '../shared/ipc'

declare global {
  interface Window {
    checkfy: CheckfyBridge
  }
}
