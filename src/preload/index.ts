import { contextBridge, ipcRenderer, webUtils } from 'electron'

const api: AnvilApi = {
  startTheme: ipcRenderer.sendSync('theme'),
  getState: () => ipcRenderer.invoke('state'),
  createWorkspace: () => ipcRenderer.invoke('workspace.create'),
  renameWorkspace: (workspaceId, name) =>
    ipcRenderer.invoke('workspace.update', workspaceId, { name }),
  setWorkspaceColor: (workspaceId, color) =>
    ipcRenderer.invoke('workspace.update', workspaceId, { color }),
  moveWorkspace: (workspaceId, step) => ipcRenderer.invoke('workspace.move', workspaceId, step),
  closeWorkspace: (workspaceId) => ipcRenderer.invoke('workspace.close', workspaceId),
  createSession: (workspaceId) => ipcRenderer.invoke('session.create', workspaceId),
  renameSession: (sessionId, title) => ipcRenderer.invoke('session.update', sessionId, { title }),
  showSession: (sessionId) => ipcRenderer.invoke('session.seen', sessionId),
  closeSession: (sessionId) => ipcRenderer.invoke('session.close', sessionId),
  answerCloseQuestion: (id, confirmed) =>
    ipcRenderer.invoke('closeQuestion.answer', id, confirmed),
  selectFolder: (sessionId) => ipcRenderer.invoke('folder.select', sessionId),
  setOptions: (sessionId, patch) => ipcRenderer.invoke('session.setOptions', sessionId, patch),
  setDefaults: (patch) => ipcRenderer.invoke('settings.update', patch),
  setTheme: (theme) => ipcRenderer.invoke('theme.update', theme),
  setSound: (on) => ipcRenderer.invoke('settings.setSound', on),
  updateUsage: () => ipcRenderer.invoke('usage.update'),
  loadItems: (sessionId) => ipcRenderer.invoke('session.load', sessionId),
  findFile: (sessionId, itemId, name) => ipcRenderer.invoke('file.find', sessionId, itemId, name),
  readFile: (sessionId, itemId, name) => ipcRenderer.invoke('file.read', sessionId, itemId, name),
  complete: (sessionId, word) => ipcRenderer.invoke('session.complete', sessionId, word),
  isOnDisk: (file) => webUtils.getPathForFile(file) !== '',
  addPicture: (data) => ipcRenderer.invoke('picture.add', data),
  send: (sessionId, text, pictures) =>
    ipcRenderer.invoke('session.send', sessionId, text, pictures),
  askSideQuestion: (sessionId, question) =>
    ipcRenderer.invoke('session.askSideQuestion', sessionId, question),
  answer: (sessionId, itemId, allow, answers) =>
    ipcRenderer.invoke('session.answer', sessionId, itemId, allow, answers),
  answerQuestion: (sessionId, start) =>
    ipcRenderer.invoke('session.answerQuestion', sessionId, start),
  stop: (sessionId) => ipcRenderer.invoke('session.stop', sessionId),
  removeNotice: (sessionId, itemId) =>
    ipcRenderer.invoke('session.removeNotice', sessionId, itemId),
  onEvent: (listener) => {
    ipcRenderer.on('event', (_, event) => listener(event))
  }
}

contextBridge.exposeInMainWorld('anvil', api)
