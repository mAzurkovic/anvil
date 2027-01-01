import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { requestNames } from '../shared/requests'

const requests = Object.fromEntries(
  requestNames.map((name) => [name, (...args: unknown[]) => ipcRenderer.invoke(name, ...args)])
) as unknown as Pick<AnvilApi, (typeof requestNames)[number]>

const api: AnvilApi = {
  ...requests,
  startTheme: ipcRenderer.sendSync('theme'),
  isOnDisk: (file) => webUtils.getPathForFile(file) !== '',
  onEvent: (listener) => {
    ipcRenderer.on('event', (_, event) => listener(event))
  }
}

contextBridge.exposeInMainWorld('anvil', api)
