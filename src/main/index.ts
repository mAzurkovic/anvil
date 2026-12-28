import { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { start, type AgentEvent } from './claude'
import { readTerminal } from './terminal'

if (app.isPackaged && !app.requestSingleInstanceLock()) app.exit()

const terminal = app.isPackaged
  ? app.whenReady().then(() =>
      readTerminal({
        shell: userInfo().shell!,
        home: homedir(),
        locale: app.getSystemLocale(),
        env: process.env
      })
    )
  : undefined

protocol.registerSchemesAsPrivileged([
  { scheme: 'anvil', privileges: { standard: true, secure: true } }
])

const items = new Map<string, Item>()
let folder: string | null = null
let state: Session['state'] = 'new'
let agent: ReturnType<typeof start> | null = null
let resumeId: string | undefined

function shortFolder() {
  const home = homedir()
  return folder && `${folder}/`.startsWith(`${home}/`) ? `~${folder.slice(home.length)}` : folder
}

function stateEvent(): StateEvent {
  return { type: 'state', workspaces: [], sessions: [{ folder: shortFolder(), state }] }
}

app.whenReady().then(() => {
  protocol.handle('anvil', (request) => {
    const file = join(__dirname, '../renderer', new URL(request.url).pathname)
    return net.fetch(pathToFileURL(file).href)
  })

  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    webPreferences: { preload: join(__dirname, '../preload/index.js') }
  })

  function showWindow() {
    if (window.isDestroyed()) return
    app.show()
    window.restore()
    window.show()
    app.focus({ steal: true })
  }

  app.on('second-instance', showWindow)
  app.on('activate', showWindow)

  function emit(event: StateEvent | ItemEvent) {
    if (!window.isDestroyed()) window.webContents.send('event', event)
  }

  function setState(next: Session['state']) {
    state = next
    emit(stateEvent())
  }

  function setItem(item: Item) {
    items.set(item.id, item)
    emit({ type: 'item', item })
  }

  function onAgentEvent(event: AgentEvent) {
    if (event.type === 'started') resumeId = event.resumeId
    else if (event.type === 'item') setItem(event.item)
    else if (event.type === 'closed' || !event.more) {
      if (event.type === 'closed') agent = null
      setState('ready')
    }
  }

  ipcMain.handle('state', stateEvent)

  ipcMain.handle('folder.select', async () => {
    const { filePaths } = await dialog.showOpenDialog(window, { properties: ['openDirectory'] })
    if (filePaths.length && state === 'new') {
      folder = filePaths[0]
      emit(stateEvent())
    }
  })

  ipcMain.handle('session.load', () => [...items.values()])

  ipcMain.handle('session.send', (_, text: string) => {
    if (!text.trim() || !folder) return
    setItem({ id: randomUUID(), kind: 'user', text })
    setState('working')
    agent ??= start({ folder, resumeId, terminal }, onAgentEvent)
    agent.send(text)
  })

  ipcMain.handle('session.answer', (_, itemId: string, allow: boolean) =>
    agent?.answer(itemId, allow)
  )

  ipcMain.handle('session.stop', () => agent?.stop())

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })

  window.webContents.on('will-navigate', (event) => {
    if (event.url !== window.webContents.getURL()) event.preventDefault()
  })

  window.loadURL(process.env.ELECTRON_RENDERER_URL ?? 'anvil://app/index.html')
})
