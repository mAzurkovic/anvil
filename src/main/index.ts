import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import { homedir, userInfo } from 'node:os'
import { basename, join } from 'node:path'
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

interface OpenWorkspace {
  id: string
  name: string | null
  color: string
  folder: string | null
  front: string
}

interface OpenSession extends Session {
  items: Map<string, Item>
  agent: ReturnType<typeof start> | null
  resumeId?: string
}

const colors = ['#0f7a74', '#4a57c4', '#a03a7e', '#6a761b', '#1f6fb2']
const workspaces = new Map<string, OpenWorkspace>()
const sessions = new Map<string, OpenSession>()
let front: OpenWorkspace = addWorkspace(null)

function addWorkspace(folder: string | null) {
  const id = randomUUID()
  const uses = (color: string) =>
    [...workspaces.values()].filter((workspace) => workspace.color === color).length
  const [color] = colors.toSorted((a, b) => uses(a) - uses(b))
  const workspace: OpenWorkspace = {
    id,
    name: null,
    color,
    folder: null,
    front: addSession(id, folder)
  }
  workspaces.set(id, workspace)
  return workspace
}

function addSession(workspaceId: string, folder: string | null) {
  const id = randomUUID()
  sessions.set(id, {
    id,
    workspaceId,
    title: 'New session',
    folder,
    state: 'new',
    items: new Map(),
    agent: null
  })
  return id
}

function sessionsOf(workspace: OpenWorkspace) {
  return [...sessions.values()].filter(({ workspaceId }) => workspaceId === workspace.id)
}

function neighbor<T>(list: T[], item: T): T | undefined {
  const index = list.indexOf(item)
  return list[index + 1] ?? list[index - 1]
}

function nameOf({ name, folder }: OpenWorkspace) {
  if (name) return name
  return folder ? basename(folder) || folder : 'New workspace'
}

function shortFolder(folder: string | null) {
  const home = homedir()
  return folder && `${folder}/`.startsWith(`${home}/`) ? `~${folder.slice(home.length)}` : folder
}

function stateEvent(): StateEvent {
  return {
    type: 'state',
    workspaces: [...workspaces.values()].map((workspace) => ({
      id: workspace.id,
      name: nameOf(workspace),
      color: workspace.color,
      front: workspace.front
    })),
    sessions: [...sessions.values()].map(({ id, workspaceId, title, folder, state }) => ({
      id,
      workspaceId,
      title,
      folder: shortFolder(folder),
      state
    })),
    front: front.front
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

  function closeWorkspace(workspace: OpenWorkspace) {
    const closed = sessionsOf(workspace)
    const { folder } = sessions.get(workspace.front)!
    const next = neighbor([...workspaces.values()], workspace)
    workspaces.delete(workspace.id)
    for (const { id } of closed) sessions.delete(id)
    if (front === workspace) front = next ?? addWorkspace(folder)
    emit(stateEvent())
    for (const { agent } of closed) agent?.close()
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

  ipcMain.handle('workspace.create', () => {
    front = [...workspaces.values()].find(({ folder }) => !folder) ?? addWorkspace(null)
    emit(stateEvent())
  })

  ipcMain.handle('workspace.update', (_, workspaceId: string, name: string) => {
    const workspace = workspaces.get(workspaceId)
    const newName = name.trim()
    if (!workspace || !newName || newName === nameOf(workspace)) return
    workspace.name = newName
    emit(stateEvent())
  })

  ipcMain.handle('workspace.close', (_, workspaceId: string) => {
    const workspace = workspaces.get(workspaceId)
    if (workspace) closeWorkspace(workspace)
  })

  ipcMain.handle('session.create', (_, workspaceId: string = front.id) => {
    const workspace = workspaces.get(workspaceId)
    if (!workspace) return
    front = workspace
    const unsent = sessionsOf(front).find(({ state }) => state === 'new')
    front.front = unsent?.id ?? addSession(front.id, front.folder)
    emit(stateEvent())
  })

  ipcMain.handle('session.seen', (_, sessionId: string) => {
    const session = sessions.get(sessionId)
    if (!session) return
    front = workspaces.get(session.workspaceId)!
    front.front = sessionId
    emit(stateEvent())
  })

  ipcMain.handle('session.close', (_, sessionId: string = front.front) => {
    const session = sessions.get(sessionId)
    if (!session) return
    const workspace = workspaces.get(session.workspaceId)!
    const next = neighbor(sessionsOf(workspace), session)
    if (!next) return closeWorkspace(workspace)
    sessions.delete(sessionId)
    if (workspace.front === sessionId) workspace.front = next.id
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
    workspaces.get(session.workspaceId)!.folder ??= session.folder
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
