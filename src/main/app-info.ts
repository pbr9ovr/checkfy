import { app } from 'electron'
import { COPY } from '../shared/copy'
import { handleInvoke } from './ipc'

export function registerAppIpc(): void {
  handleInvoke('app:get-info', () => ({ name: COPY.app.name, version: app.getVersion() }))
}
