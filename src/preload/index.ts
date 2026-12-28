import { contextBridge, ipcRenderer } from 'electron'

const api: AnvilApi = { getState: () => ipcRenderer.invoke('state') }

contextBridge.exposeInMainWorld('anvil', api)
