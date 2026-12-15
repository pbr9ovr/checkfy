import { contextBridge, ipcRenderer } from 'electron'
import { BRIDGE_KEY } from '../shared/ipc'
import { createBridge } from './bridge'

contextBridge.exposeInMainWorld(BRIDGE_KEY, createBridge(ipcRenderer))
