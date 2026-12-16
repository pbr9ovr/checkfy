import { handleInvoke } from '../ipc'
import type { ModelSelection } from './model-selection'

export function registerModelIpc(deps: { models: ModelSelection }): void {
  const { models } = deps

  handleInvoke('model:list', () => models.list())

  // The contract types the argument as a string, but the renderer is untrusted: it goes to `select`
  // as it arrived, and `select` checks it at runtime.
  handleInvoke('model:select', (id: unknown) => models.select(id))
}
