import { contextBridge, ipcRenderer } from 'electron'

const api: AnvilApi = {
  getState: () => ipcRenderer.invoke('state'),
  createSession: () => ipcRenderer.invoke('session.create'),
  showSession: (sessionId) => ipcRenderer.invoke('session.seen', sessionId),
  closeSession: (sessionId) => ipcRenderer.invoke('session.close', sessionId),
  selectFolder: (sessionId) => ipcRenderer.invoke('folder.select', sessionId),
  loadItems: (sessionId) => ipcRenderer.invoke('session.load', sessionId),
  send: (sessionId, text) => ipcRenderer.invoke('session.send', sessionId, text),
  answer: (sessionId, itemId, allow) =>
    ipcRenderer.invoke('session.answer', sessionId, itemId, allow),
  stop: (sessionId) => ipcRenderer.invoke('session.stop', sessionId),
  onEvent: (listener) => {
    ipcRenderer.on('event', (_, event) => listener(event))
  }
}

contextBridge.exposeInMainWorld('anvil', api)
