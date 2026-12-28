import { app, BrowserWindow, ipcMain, net, protocol } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

protocol.registerSchemesAsPrivileged([
  { scheme: 'anvil', privileges: { standard: true, secure: true } }
])

app.whenReady().then(() => {
  protocol.handle('anvil', (request) => {
    const file = join(__dirname, '../renderer', new URL(request.url).pathname)
    return net.fetch(pathToFileURL(file).href)
  })

  ipcMain.handle('state', (): StateEvent => ({ type: 'state', workspaces: [], sessions: [] }))

  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    webPreferences: { preload: join(__dirname, '../preload/index.js') }
  })
  window.loadURL(process.env.ELECTRON_RENDERER_URL ?? 'anvil://app/index.html')
})
