import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, shell } from 'electron'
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

interface OpenSession extends Session {
  items: Map<string, Item>
  agent: ReturnType<typeof start> | null
  resumeId?: string
}

const sessions = new Map<string, OpenSession>()
let front: string = addSession(null)

function addSession(folder: string | null) {
  const id = randomUUID()
  sessions.set(id, {
    id,
    title: 'New session',
    folder,
    state: 'new',
    items: new Map(),
    agent: null
  })
  return id
}

function shortFolder(folder: string | null) {
  const home = homedir()
  return folder && `${folder}/`.startsWith(`${home}/`) ? `~${folder.slice(home.length)}` : folder
}

function stateEvent(): StateEvent {
  return {
    type: 'state',
    workspaces: [],
    sessions: [...sessions.values()].map(({ id, title, folder, state }) => ({
      id,
      title,
      folder: shortFolder(folder),
      state
    })),
    front
  }
}

app.whenReady().then(() => {
  protocol.handle('anvil', (request) => {
    const file = join(__dirname, '../renderer', new URL(request.url).pathname)
    return net.fetch(pathToFileURL(file).href)
  })

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' }
    ])
  )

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

  function setItem(session: OpenSession, item: Item) {
    session.items.set(item.id, item)
    emit({ type: 'item', sessionId: session.id, item })
  }

  function bringToFront(sessionId: string) {
    front = sessionId
    emit(stateEvent())
  }

  function onAgentEvent(session: OpenSession, event: AgentEvent) {
    if (!sessions.has(session.id)) return
    if (event.type === 'started') session.resumeId = event.resumeId
    else if (event.type === 'item') setItem(session, event.item)
    else if (event.type === 'closed' || !event.more) {
      if (event.type === 'closed') session.agent = null
      session.state = 'ready'
      emit(stateEvent())
    }
  }

  ipcMain.handle('state', stateEvent)

  ipcMain.handle('session.create', () => {
    const unsent = [...sessions.values()].find(({ state }) => state === 'new')
    bringToFront(unsent?.id ?? addSession(sessions.get(front)!.folder))
  })

  ipcMain.handle('session.seen', (_, sessionId: string) => {
    if (sessions.has(sessionId)) bringToFront(sessionId)
  })

  ipcMain.handle('session.close', (_, sessionId: string = front) => {
    const session = sessions.get(sessionId)
    if (!session) return
    const ids = [...sessions.keys()]
    const index = ids.indexOf(sessionId)
    sessions.delete(sessionId)
    if (front === sessionId) {
      front = ids[index + 1] ?? ids[index - 1] ?? addSession(session.folder)
    }
    emit(stateEvent())
    session.agent?.close()
  })

  ipcMain.handle('folder.select', async (_, sessionId: string) => {
    const { filePaths } = await dialog.showOpenDialog(window, { properties: ['openDirectory'] })
    const session = sessions.get(sessionId)
    if (filePaths.length && session?.state === 'new') {
      session.folder = filePaths[0]
      emit(stateEvent())
    }
  })

  ipcMain.handle('session.load', (_, sessionId: string) => [
    ...(sessions.get(sessionId)?.items.values() ?? [])
  ])

  ipcMain.handle('session.send', (_, sessionId: string, text: string) => {
    const session = sessions.get(sessionId)
    if (!session?.folder || !text.trim()) return
    if (session.state === 'new') session.title = text.trim().split(/\s+/).slice(0, 5).join(' ')
    session.state = 'working'
    setItem(session, { id: randomUUID(), kind: 'user', text })
    emit(stateEvent())
    session.agent ??= start(
      { folder: session.folder, resumeId: session.resumeId, terminal },
      (event) => onAgentEvent(session, event)
    )
    session.agent.send(text)
  })

  ipcMain.handle('session.answer', (_, sessionId: string, itemId: string, allow: boolean) =>
    sessions.get(sessionId)?.agent?.answer(itemId, allow)
  )

  ipcMain.handle('session.stop', (_, sessionId: string) => sessions.get(sessionId)?.agent?.stop())

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })

  window.webContents.on('will-navigate', (event) => {
    if (event.url !== window.webContents.getURL()) event.preventDefault()
  })

  window.loadURL(process.env.ELECTRON_RENDERER_URL ?? 'anvil://app/index.html')
})
