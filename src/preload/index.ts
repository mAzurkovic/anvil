import { contextBridge, ipcRenderer } from 'electron'

const api: AnvilApi = {
  getState: () => ipcRenderer.invoke('state'),
  selectFolder: () => ipcRenderer.invoke('folder.select'),
  loadItems: () => ipcRenderer.invoke('session.load'),
  send: (text) => ipcRenderer.invoke('session.send', text),
  answer: (itemId, allow) => ipcRenderer.invoke('session.answer', itemId, allow),
  stop: () => ipcRenderer.invoke('session.stop'),
  onEvent: (listener) => {
    ipcRenderer.on('event', (_, event) => listener(event))
  }
}

contextBridge.exposeInMainWorld('anvil', api)
