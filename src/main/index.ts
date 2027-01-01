import type { ModelInfo } from '@anthropic-ai/claude-agent-sdk'
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, net, powerMonitor, protocol, shell } from 'electron'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { homedir, userInfo } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { colors } from '../colors'
import { fileTools, pictureType } from '../files'
import { inboxState } from '../states'
import { needOf } from './need'
import { themes } from '../themes'
import { shortPath } from './actions'
import {
  loadClaudeSettings,
  loadFolderSettings,
  loadModels,
  loadUsage,
  start
} from './claude'
import * as codex from './codex'
import { complete } from './completions'
import { isFile, namedPath, readContent } from './files'
import { endProcesses } from './processes'
import { openStorage, optionNames, type SavedSession, type SavedWorkspace } from './storage'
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

type AgentModel = Pick<ModelInfo, 'value' | 'resolvedModel' | 'displayName' | 'supportsAutoMode'> & {
  supportedEffortLevels?: string[]
  overflow?: boolean
}

interface OpenSession extends Omit<Session, 'options' | 'workingSince' | 'need'>, SavedSession {
  state: 'new' | 'working' | 'ready'
  items: Map<string, Item>
  process: ReturnType<typeof start | typeof codex.start> | null
  turnStartedAt?: number
  backgroundEnd?: NodeJS.Timeout
}

const MIN_MS_BETWEEN_SOUNDS = 1000
const NEW_TURN_AFTER_BACKGROUND_MS = 1000
const FIRST_MODELS = 4

const defaultTitle = 'New session'
const workspaces = new Map<string, SavedWorkspace>()
const sessions = new Map<string, OpenSession>()
const unsavedPictures = new Map<string, Uint8Array<ArrayBuffer>>()
let front: SavedWorkspace
let saveError: string | null = null
let closeQuestion: CloseQuestion | null = null
let onConfirm = () => {}
const models: Record<Agent, AgentModel[]> = { claude: [], codex: [] }
let codexProblem: StateEvent['codexProblem'] = null
const noUsage: Usage = {
  plan: null,
  session: null,
  limits: [],
  extra: null,
  updatedAt: null,
  failed: false
}
let sound = true
let lastSoundAt = -Infinity
let waiting = new Map<string, ReturnType<typeof inboxState>>()
const usage = { claude: noUsage, codex: noUsage }
const usageUpdating = new Set<Agent>()
const usageRequested = new Set<Agent>()

type ReportedOptions = Options &
  Partial<Pick<SavedSession, 'folder' | 'reportedModel' | 'reportedMode'>>

const noOptions: Options = { agent: 'claude', model: null, effort: null, mode: null }
const defaults = { ...noOptions }
let theme: string
const notOffered = ['bypassPermissions', 'fullAccess', 'custom']
const agentOptions = new Map<string, Options | null>()

function optionsKey({ agent, folder, model, reportedModel }: ReportedOptions) {
  return JSON.stringify([agent, folder ?? null, reportedModel ?? model])
}

function addWorkspace(folder: string | null) {
  const id = randomUUID()
  const uses = (color: string) =>
    [...workspaces.values()].filter((workspace) => workspace.color === color).length
  const [{ value: color }] = colors.toSorted((a, b) => uses(a.value) - uses(b.value))
  const workspace: SavedWorkspace = {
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
    title: defaultTitle,
    folder,
    state: 'new',
    question: null,
    suggestion: null,
    activity: null,
    background: [],
    resumeId: null,
    unread: false,
    updatedAt: null,
    ...defaults,
    reportedModel: null,
    reportedMode: null,
    chosen: [],
    items: new Map(),
    process: null
  })
  return id
}

function sessionsOf(workspace: SavedWorkspace) {
  return [...sessions.values()].filter(({ workspaceId }) => workspaceId === workspace.id)
}

function countWorking(list: OpenSession[]) {
  return list.filter(({ state }) => state === 'working').length
}

function agentsIn(count: number) {
  return count === 1 ? '1 agent' : `${count} agents`
}

function stateOf({ state, question, items }: OpenSession) {
  const asks = [...items.values()].some((item) => item.kind === 'approval' && item.answer === null)
  return asks || question !== null ? 'needs' : state
}

function neighbor<T>(list: T[], item: T): T | undefined {
  const index = list.indexOf(item)
  return list[index + 1] ?? list[index - 1]
}

function nameOf({ name, folder }: SavedWorkspace) {
  if (name) return name
  return folder ? basename(folder) || folder : 'New workspace'
}

function shortFolder(folder: string | null) {
  const home = homedir()
  return folder && `${folder}/`.startsWith(`${home}/`) ? `~${folder.slice(home.length)}` : folder
}

function modelOf(options: ReportedOptions) {
  const { model } = options
  const reportedModel =
    options.reportedModel ?? (model === null ? agentOptions.get(optionsKey(options))?.model : null)
  const matches = models[options.agent].filter(({ value, resolvedModel }) =>
    reportedModel
      ? [value, resolvedModel].includes(reportedModel)
      : value === (model ?? 'default')
  )
  return (
    matches.find(({ value }) => value === model) ??
    matches.find(({ value }) => value !== 'default') ??
    matches[0]
  )
}

function listedModel(options: ReportedOptions) {
  const info = modelOf(options)
  return info?.value === 'default' ? undefined : info
}

function lacksEffort(options: ReportedOptions) {
  const info = modelOf(options)
  const levels = info?.supportedEffortLevels ?? []
  return info !== undefined && options.effort !== null && !levels.includes(options.effort)
}

function applyDefaults() {
  for (const session of sessions.values()) {
    if (session.state !== 'new') continue
    if (!session.chosen.includes('model')) session.agent = defaults.agent
    for (const name of optionNames) {
      if (!session.chosen.includes(name)) session[name] = defaults[name]
    }
  }
}

function shownOptions(options: ReportedOptions): ShownOptions {
  const { agent, model, effort, mode, reportedModel, reportedMode } = options
  const info = modelOf(options)
  const listed = listedModel(options)
  const own = agentOptions.get(optionsKey(options))
  return {
    own,
    agent,
    model: listed?.value ?? model,
    modelName: listed?.displayName ?? reportedModel ?? model ?? own?.model ?? null,
    effort: (lacksEffort(options) ? null : effort) ?? own?.effort ?? null,
    efforts: info ? (info.supportedEffortLevels ?? null) : effort ? [effort] : [],
    mode: reportedMode ?? mode ?? own?.mode ?? null,
    auto: agent === 'codex' || (info?.supportsAutoMode ?? false)
  }
}

function listModels(agent: Agent) {
  const listed = models[agent].filter(({ value }) => value !== 'default')
  const marked = listed.some(({ overflow }) => overflow)
  return listed.map(({ value, displayName, overflow = false }, index) => ({
    value,
    name: displayName,
    extra: marked ? overflow : index >= FIRST_MODELS
  }))
}

function withNeed(session: Omit<Session, 'need'>): Session {
  const shown = { ...session, need: null }
  if (!inboxState(shown)) return shown
  return { ...shown, need: needOf(sessions.get(session.id)!.items, session.question) }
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
    sessions: [...sessions.values()].map((session) => withNeed({
      id: session.id,
      workspaceId: session.workspaceId,
      title: session.title,
      folder: shortFolder(session.folder),
      state: stateOf(session),
      unread: session.unread,
      updatedAt: session.updatedAt,
      question: session.question,
      suggestion: session.suggestion,
      workingSince: session.state === 'working' ? (session.turnStartedAt ?? null) : null,
      activity: session.activity,
      background: session.background,
      options: shownOptions(session)
    })),
    models: { claude: listModels('claude'), codex: listModels('codex') },
    codexProblem,
    defaults: { ...shownOptions(defaults), ...defaults },
    sound,
    claudeModel: shownOptions(noOptions).modelName,
    usage,
    front: front.front,
    saveError,
    closeQuestion
  }
}

function setTheme(value?: string) {
  const selected = themes.find((known) => known.value === value) ?? themes[0]
  theme = selected.value
  nativeTheme.themeSource = selected.scheme
}

function openSavedData() {
  const file = join(app.getPath('userData'), app.isPackaged ? 'anvil.db' : 'anvil-dev.db')
  try {
    const storage = openStorage(file)
    const saved = storage.load()
    Object.assign(defaults, saved.defaults)
    setTheme(saved.theme)
    sound = saved.sound
    for (const { inFront, ...workspace } of saved.workspaces) {
      workspace.color = colors.find(({ old }) => old === workspace.color)?.value ?? workspace.color
      workspaces.set(workspace.id, workspace)
      if (inFront) front = workspace
    }
    for (const session of saved.sessions) {
      sessions.set(session.id, {
        ...session,
        state: 'new',
        question: null,
        suggestion: null,
        activity: null,
        background: [],
        items: new Map(),
        process: null
      })
    }
    for (const { sessionId, item } of saved.items) {
      const session = sessions.get(sessionId)
      if (!session) continue
      if (item.kind === 'side' && item.state === 'running') {
        Object.assign(item, { state: 'failed', text: 'Anvil quit before the answer.' })
      }
      session.items.set(item.id, item)
      session.state = 'ready'
    }
    front ??= addWorkspace(null)
    return storage
  } catch (error) {
    dialog.showErrorBox('Anvil cannot read its saved data', `${(error as Error).message}\n\n${file}`)
  }
}

app.whenReady().then(() => {
  const storage = openSavedData()
  if (!storage) return app.exit()

  // The packaged app has its icon in the bundle. Without this, `npm run dev` shows the Electron icon.
  if (!app.isPackaged) app.dock?.setIcon(join(__dirname, '../../resources/icon.png'))

  protocol.handle('anvil', (request) => {
    const { host, pathname } = new URL(request.url)
    if (host === 'picture') {
      const data = loadPicture(pathname.slice(1))
      if (!data) return new Response(null, { status: 404 })
      return new Response(data, { headers: { 'content-type': pictureType(data)! } })
    }
    const file = join(__dirname, '../renderer', pathname)
    return net.fetch(pathToFileURL(file).href)
  })

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        role: 'appMenu',
        submenu: [
          { role: 'about' },
          { type: 'separator' },
          { label: 'Settings...', accelerator: 'CommandOrControl+,', click: openSettings },
          { type: 'separator' },
          { role: 'services' },
          { type: 'separator' },
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit' }
        ]
      },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' }
    ])
  )

  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    show: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: true,
    trafficLightPosition: { x: 16, y: 13 },
    webPreferences: { preload: join(__dirname, '../preload/index.js') }
  })

  window.once('ready-to-show', () => {
    window.show()
    app.on('second-instance', showWindow)
    app.on('activate', showWindow)
  })

  function showWindow() {
    if (window.isDestroyed()) return
    app.show?.()
    window.restore()
    window.show()
    app.focus({ steal: true })
  }

  function openSettings() {
    if (closeQuestion || window.isDestroyed()) return
    const minimized = window.isMinimized()
    if (minimized) showWindow()
    emit({ type: 'settings', toggle: !minimized })
  }

  let quitting = false
  let agentsEnded = false

  window.on('close', (event) => {
    event.preventDefault()
    app.quit()
  })

  app.on('before-quit', (event) => {
    if (agentsEnded) return
    event.preventDefault()
    const count = countWorking([...sessions.values()])
    const canAsk = !window.isDestroyed() && !window.webContents.isCrashed()
    if (!canAsk || (!closeQuestion && !count)) return stopAndQuit()
    showWindow()
    askToClose(
      {
        title: `Stop ${agentsIn(count)} and quit?`,
        text: 'You can continue the chats after a restart.',
        button: 'Stop and quit'
      },
      stopAndQuit
    )
  })

  powerMonitor.on('shutdown', stopAndQuit)

  async function stopAndQuit() {
    if (quitting) return
    quitting = true
    if (!window.isDestroyed()) window.destroy()
    saveBeforeQuit()
    await endProcesses()
    agentsEnded = true
    app.quit()
  }

  function askToClose(question: Omit<CloseQuestion, 'id'>, confirm: () => void) {
    if (closeQuestion) return
    closeQuestion = { id: randomUUID(), ...question }
    onConfirm = confirm
    emit(stateEvent())
  }

  function saveBeforeQuit() {
    for (const session of sessions.values()) {
      if (!['working', 'needs'].includes(stateOf(session)) && !session.background.length) continue
      session.unread = true
      closeOpenItems(session)
      if (session.state !== 'working') continue
      const name = session.agent === 'codex' ? 'ChatGPT' : 'Claude'
      setItem(session, { id: randomUUID(), kind: 'info', text: `Anvil quit before ${name} finished.` })
    }
    changed()
    if (saveError) {
      const items = [...sessions.values()].flatMap(({ id, items }) =>
        [...items.values()].map((item) => ({ sessionId: id, item }))
      )
      save(() => storage!.saveState(workspaces.values(), sessions.values(), front, defaults, sound, theme, items))
      for (const { sessionId, item } of items) {
        if (item.kind === 'user') savePictures(sessionId, item.pictures)
      }
    }
    storage!.close()
  }

  function emit(event: AnvilEvent) {
    if (window.isDestroyed()) return
    window.webContents.send('event', event)
    if (event.type === 'state') updateAlerts(event)
  }

  function updateAlerts({ sessions, front }: StateEvent) {
    const before = waiting
    waiting = new Map(sessions.map((session) => [session.id, inboxState(session)]))
    app.setBadgeCount([...waiting.values()].filter(Boolean).length)
    const startsToWait = [...waiting].some(
      ([id, state]) => state && id !== front && before.has(id) && before.get(id) !== state
    )
    if (!sound || !startsToWait || performance.now() - lastSoundAt < MIN_MS_BETWEEN_SOUNDS) return
    lastSoundAt = performance.now()
    execFile('/usr/bin/afplay', ['/System/Library/Sounds/Glass.aiff'], (error) => {
      if (error) console.error(error)
    })
  }

  function save(write: () => void) {
    try {
      write()
    } catch (error) {
      console.error(error)
      if (saveError) return
      saveError = (error as Error).message
      emit(stateEvent())
    }
  }

  function changed() {
    sessions.get(front.front)!.unread = false
    save(() => storage!.saveState(workspaces.values(), sessions.values(), front, defaults, sound, theme))
    emit(stateEvent())
    loadAgentOptions()
  }

  const claudeReplies = new Map<string | undefined, ReturnType<typeof loadClaudeSettings>>()

  function askClaude(model?: string) {
    const reply =
      claudeReplies.get(model) ?? loadClaudeSettings(app.getPath('userData'), terminal, model)
    claudeReplies.set(model, reply)
    return reply
  }

  async function loadOwnOptions(options: ReportedOptions): Promise<Options | null> {
    const { agent, folder, model, reportedModel } = options
    if (agent === 'codex') {
      const cwd = folder ?? app.getPath('userData')
      return codex.loadCodexSettings(cwd, terminal, reportedModel ?? model)
    }
    const own = folder ? await loadFolderSettings(folder) : {}
    const { applied, effective } = await askClaude(reportedModel ?? model ?? own.model)
    if (!applied) return null
    const mode = own.permissions?.defaultMode ?? effective?.permissions?.defaultMode ?? 'default'
    return { agent, model: applied.model, effort: own.effortLevel ?? applied.effort, mode }
  }

  const optionsLoading = new Set<string>()

  function loadAgentOptions(again = false) {
    if (again) claudeReplies.clear()
    for (const options of [sessions.get(front.front)!, defaults, noOptions]) {
      const key = optionsKey(options)
      if (optionsLoading.has(key) || (agentOptions.has(key) && !again)) continue
      optionsLoading.add(key)
      loadOwnOptions(options)
        .catch((error) => {
          console.error(error)
          return null
        })
        .then((loaded) => {
          optionsLoading.delete(key)
          agentOptions.set(key, loaded)
          emit(stateEvent())
        })
    }
  }

  async function updateUsage(agent: Agent) {
    usageRequested.add(agent)
    if (usageUpdating.has(agent)) return
    usageUpdating.add(agent)
    while (usageRequested.delete(agent)) {
      try {
        const loaded = await (agent === 'codex'
          ? codex.loadUsage(terminal)
          : loadUsage(app.getPath('userData'), terminal))
        usage[agent] = { ...loaded, updatedAt: Date.now(), failed: false }
      } catch (error) {
        console.error(error)
        usage[agent] = { ...usage[agent], failed: true }
      }
      emit(stateEvent())
    }
    usageUpdating.delete(agent)
  }

  function updateAllUsage() {
    updateUsage('claude')
    updateUsage('codex')
  }

  function setItem(session: OpenSession, item: Item) {
    session.items.set(item.id, item)
    save(() => storage!.saveItem(session.id, item))
    emit({ type: 'item', sessionId: session.id, item })
  }

  function loadPicture(id: string) {
    return unsavedPictures.get(id) ?? storage!.loadPicture(id)
  }

  function savePictures(sessionId: string, ids: string[] = []) {
    for (const id of ids) {
      const data = unsavedPictures.get(id)
      if (!data) continue
      save(() => {
        storage!.savePicture(sessionId, id, data)
        unsavedPictures.delete(id)
      })
    }
  }

  function closeWorkspace(workspace: SavedWorkspace) {
    const closed = sessionsOf(workspace)
    const { folder } = sessions.get(workspace.front)!
    const next = neighbor([...workspaces.values()], workspace)
    workspaces.delete(workspace.id)
    for (const { id } of closed) sessions.delete(id)
    if (front === workspace) front = next ?? addWorkspace(folder)
    changed()
    for (const { process } of closed) process?.close()
  }

  function closeSession(session: OpenSession) {
    const workspace = workspaces.get(session.workspaceId)!
    const next = neighbor(sessionsOf(workspace), session)
    if (!next) return closeWorkspace(workspace)
    sessions.delete(session.id)
    if (workspace.front === session.id) workspace.front = next.id
    changed()
    session.process?.close()
  }

  function removeItems(session: OpenSession, ids: string[]) {
    for (const id of ids) {
      session.items.delete(id)
      save(() => storage!.deleteItem(session.id, id))
    }
    emit({ type: 'items', sessionId: session.id, items: [...session.items.values()] })
  }

  function askForNewConversation(session: OpenSession, promptIds: string[]) {
    const prompts = promptIds.map((id) => session.items.get(id) as TextItem)
    session.question = {
      text: prompts.flatMap(({ text }) => (text.trim() ? text : [])).join('\n\n'),
      pictures: prompts.flatMap(({ pictures = [] }) => pictures)
    }
    removeItems(session, promptIds)
  }

  function closeOpenItems(session: OpenSession) {
    for (const item of session.items.values()) {
      if (item.kind === 'tool' && item.state === 'running') {
        setItem(session, { ...item, state: 'failed' })
      } else if (item.kind === 'approval' && item.answer === null) {
        setItem(session, { ...item, answer: 'closed' })
      }
    }
  }

  async function setOptions(session: OpenSession, patch: Partial<Options>) {
    if (session.state === 'new') {
      session.chosen = optionNames.filter((name) => name in patch || session.chosen.includes(name))
      Object.assign(session, patch)
      if ('model' in patch && lacksEffort(session)) session.effort = null
      applyDefaults()
      return changed()
    }
    try {
      const inEffect = await session.process?.change(patch)
      Object.assign(session, patch)
      if (patch.model !== undefined) session.reportedModel = null
      if (patch.mode !== undefined) session.reportedMode = null
      if (inEffect?.mode) reportMode(session, inEffect.mode)
    } catch (error) {
      if (!sessions.has(session.id)) return
      return setItem(session, { id: randomUUID(), kind: 'notice', text: (error as Error).message })
    }
    changed()
    await fitEffort(session)
  }

  async function fitEffort(session: OpenSession) {
    if (lacksEffort(session)) await setOptions(session, { effort: null })
  }

  function reportModel(session: OpenSession, model: string) {
    const switched = session.reportedModel !== null && session.reportedModel !== model
    session.reportedModel = model
    const listed = listedModel(session)?.value
    if (session.model && (switched || listed)) session.model = listed ?? model
  }

  function reportMode(session: OpenSession, mode: string) {
    session.reportedMode = mode
    if (session.mode) session.mode = notOffered.includes(mode) ? null : mode
  }

  function endBackground(session: OpenSession) {
    clearTimeout(session.backgroundEnd)
    session.backgroundEnd = undefined
    if (quitting || !sessions.has(session.id)) return
    session.background = []
    if (session.state === 'ready') session.unread = true
    changed()
  }

  function onAgentEvent(session: OpenSession, event: codex.CodexEvent) {
    if (quitting) return
    if (event.type === 'turnEnd' || (event.type === 'closed' && session.state === 'working')) {
      updateUsage(session.agent)
    }
    if (!sessions.has(session.id)) return
    if (event.type === 'started') {
      session.resumeId = event.resumeId
      session.turnStartedAt ??= Date.now()
      session.state = 'working'
      session.suggestion = null
      reportModel(session, event.model)
      reportMode(session, event.mode)
      changed()
      fitEffort(session)
    } else if (event.type === 'mode') {
      reportMode(session, event.mode)
      changed()
    } else if (event.type === 'refused') {
      session.model = event.model
      session.effort &&= event.effort
      reportMode(session, event.mode)
    } else if (event.type === 'suggestion') {
      if (session.state !== 'ready') return
      session.suggestion = event.text
      emit(stateEvent())
    } else if (event.type === 'activity') {
      if (session.activity === event.text) return
      session.activity = event.text
      emit(stateEvent())
    } else if (event.type === 'background') {
      if (!event.tasks.length && session.background.length) {
        session.backgroundEnd ??= setTimeout(() => endBackground(session), NEW_TURN_AFTER_BACKGROUND_MS)
        return
      }
      clearTimeout(session.backgroundEnd)
      session.backgroundEnd = undefined
      session.background = event.tasks
      emit(stateEvent())
    } else if (event.type === 'item') {
      setItem(session, event.item)
      if (event.item.kind === 'approval') emit(stateEvent())
    } else if (event.type === 'closed' || !event.more) {
      session.activity = null
      if (event.type === 'turnEnd' || session.state === 'working') {
        session.unread = true
        session.updatedAt = Date.now()
      }
      if (event.type === 'closed') {
        session.process = null
        if (session.background.length) endBackground(session)
        if (event.takenBack?.length) askForNewConversation(session, event.takenBack)
      }
      const { turnStartedAt: startedAt } = session
      if (startedAt) {
        session.turnStartedAt = undefined
        setItem(session, { id: randomUUID(), kind: 'turn', startedAt, endedAt: Date.now() })
      }
      session.state = 'ready'
      changed()
    }
  }

  ipcMain.handle('state', stateEvent)

  ipcMain.handle('workspace.create', () => {
    front = [...workspaces.values()].find(({ folder }) => !folder) ?? addWorkspace(null)
    changed()
  })

  ipcMain.handle('workspace.update', (_, workspaceId: string, patch: { name?: string; color?: string }) => {
    const workspace = workspaces.get(workspaceId)
    if (!workspace) return
    const name = patch.name?.trim()
    if (name && name !== nameOf(workspace)) workspace.name = name
    if (patch.color) workspace.color = patch.color
    changed()
  })

  ipcMain.handle('workspace.move', (_, workspaceId: string, step: -1 | 1) => {
    const order = [...workspaces.values()]
    const from = order.findIndex(({ id }) => id === workspaceId)
    const to = from + step
    if (from < 0 || !order[to]) return
    ;[order[from], order[to]] = [order[to], order[from]]
    workspaces.clear()
    for (const workspace of order) workspaces.set(workspace.id, workspace)
    changed()
  })

  ipcMain.handle('workspace.close', (_, workspaceId: string) => {
    const workspace = workspaces.get(workspaceId)
    if (!workspace || closeQuestion) return
    const open = sessionsOf(workspace)
    const count = countWorking(open)
    if (!count) return closeWorkspace(workspace)
    const chats = open.filter(({ items }) => [...items.values()].some(({ kind }) => kind === 'user')).length
    askToClose(
      {
        title: `Stop ${agentsIn(count)} and close "${nameOf(workspace)}"?`,
        text: chats === 1 ? 'The chat in it will be deleted.' : `All ${chats} chats in it will be deleted.`,
        button: 'Stop and close'
      },
      () => closeWorkspace(workspace)
    )
  })

  ipcMain.handle('session.create', (_, workspaceId: string = front.id) => {
    const workspace = workspaces.get(workspaceId)
    if (!workspace || closeQuestion) return
    front = workspace
    const unsent = sessionsOf(front).find(({ state }) => state === 'new')
    front.front = unsent?.id ?? addSession(front.id, front.folder)
    changed()
    // The user can have changed the settings of the agents.
    loadAgentOptions(true)
  })

  ipcMain.handle('session.update', (_, sessionId: string, patch: { title: string }) => {
    const session = sessions.get(sessionId)
    const newTitle = patch.title.trim()
    if (!session || !newTitle) return
    session.title = newTitle
    changed()
  })

  ipcMain.handle('session.seen', (_, sessionId: string) => {
    const session = sessions.get(sessionId)
    if (!session || closeQuestion) return
    front = workspaces.get(session.workspaceId)!
    front.front = sessionId
    changed()
  })

  ipcMain.handle('session.close', (_, sessionId: string = front.front) => {
    const session = sessions.get(sessionId)
    if (!session || closeQuestion) return
    if (session.state !== 'working') return closeSession(session)
    askToClose(
      {
        title: 'Stop the agent and close?',
        text: `"${session.title}" is still working.\nIts chat will be deleted.`,
        button: 'Stop and close'
      },
      () => closeSession(session)
    )
  })

  ipcMain.handle('closeQuestion.answer', (_, id: string, confirmed: boolean) => {
    if (closeQuestion?.id !== id) return
    closeQuestion = null
    if (confirmed) onConfirm()
    else emit(stateEvent())
  })

  ipcMain.handle('folder.select', async (_, sessionId: string) => {
    const { filePaths } = await dialog.showOpenDialog(window, { properties: ['openDirectory'] })
    const session = sessions.get(sessionId)
    if (filePaths.length && session?.state === 'new') {
      session.folder = filePaths[0]
      changed()
    }
  })

  ipcMain.handle('session.setOptions', (_, sessionId: string, patch: Partial<Options>) => {
    const session = sessions.get(sessionId)
    if (session) return setOptions(session, patch)
  })

  ipcMain.handle('settings.update', (_, patch: Partial<Options>) => {
    Object.assign(defaults, patch)
    if ('model' in patch && lacksEffort(defaults)) defaults.effort = null
    applyDefaults()
    changed()
  })

  ipcMain.handle('theme.update', (_, value: string) => {
    setTheme(value)
    changed()
  })

  ipcMain.on('theme', (event) => {
    event.returnValue = theme
  })

  ipcMain.handle('settings.setSound', (_, on: boolean) => {
    sound = on
    changed()
  })

  ipcMain.handle('usage.update', updateAllUsage)

  ipcMain.handle('session.load', (_, sessionId: string) => [
    ...(sessions.get(sessionId)?.items.values() ?? [])
  ])

  ipcMain.handle('file.find', async (_, sessionId: string, itemId: string, name: string) => {
    const session = sessions.get(sessionId)
    const item = session?.items.get(itemId)
    if (!session?.folder || item?.kind !== 'text') return
    const path = namedPath(item.text, name, session.folder)
    if (path && (await isFile(path))) return shortPath(path, session.folder)
  })

  ipcMain.handle('file.read', (_, sessionId: string, itemId: string, name = '') => {
    const session = sessions.get(sessionId)
    const item = session?.items.get(itemId)
    if (!session?.folder) return
    if (item?.kind === 'text') {
      const path = namedPath(item.text, name, session.folder)
      return path && readContent(path)
    }
    if (item?.kind !== 'tool') return
    if (item.summary && fileTools.includes(item.name)) {
      return readContent(resolve(session.folder, item.summary))
    }
  })

  ipcMain.handle('session.complete', (_, sessionId: string, word: string) => {
    const session = sessions.get(sessionId)
    if (session?.agent === 'codex') return []
    const folder = session?.folder
    if (!folder && word[0] === '@') return []
    return complete(folder ?? app.getPath('userData'), word, session?.state !== 'new', terminal)
  })

  ipcMain.handle('picture.add', (_, data: Uint8Array<ArrayBuffer>) => {
    const id = randomUUID()
    unsavedPictures.set(id, data)
    return id
  })

  function send(sessionId: string, { text, pictures }: Prompt) {
    const session = sessions.get(sessionId)
    if (!session?.folder || session.question !== null) return
    if (!text.trim() && !pictures.length) return
    if (session.state === 'new' && session.title === defaultTitle) {
      const words = text
        .replace(/^`{3,}.*$|^\s*([-*+]|#{1,6}) +|\*\*|`/gm, '')
        .trim()
      session.title = words.split(/\s+/).slice(0, 5).join(' ') || 'Picture'
    }
    if (session.state === 'new' && lacksEffort(session)) session.effort = null
    workspaces.get(session.workspaceId)!.folder ??= session.folder
    session.turnStartedAt ??= Date.now()
    session.state = 'working'
    session.suggestion = null
    session.updatedAt = Date.now()
    const id = randomUUID()
    const pictureData = pictures.flatMap((picture) => loadPicture(picture) ?? [])
    savePictures(sessionId, pictures)
    setItem(session, { id, kind: 'user', text, pictures })
    changed()
    openProcess(session).send(id, text, pictureData)
  }

  function openProcess(session: OpenSession) {
    session.process ??= (session.agent === 'codex' ? codex.start : start)(
      { folder: session.folder!, resumeId: session.resumeId, options: session, terminal },
      (event) => onAgentEvent(session, event)
    )
    return session.process
  }

  async function askSideQuestion(session: OpenSession, question: string) {
    const process = openProcess(session)
    if (!('askSideQuestion' in process)) return
    const item: SideItem = { id: randomUUID(), kind: 'side', question, state: 'running', text: '' }
    setItem(session, item)
    const answered = await process.askSideQuestion(question).then(
      (text) => ({ state: 'done' as const, text }),
      (error: Error) => ({ state: 'failed' as const, text: error.message })
    )
    if (!quitting && sessions.has(session.id)) setItem(session, { ...item, ...answered })
  }

  ipcMain.handle('session.removeNotice', (_, sessionId: string, itemId: string) => {
    const session = sessions.get(sessionId)
    if (session?.items.get(itemId)?.kind === 'notice') removeItems(session, [itemId])
  })

  ipcMain.handle('session.send', (_, sessionId: string, text: string, pictures: string[] = []) =>
    send(sessionId, { text, pictures })
  )

  ipcMain.handle('session.askSideQuestion', (_, sessionId: string, question: string) => {
    const session = sessions.get(sessionId)
    if (!session?.folder || session.agent !== 'claude') return
    if (session.state === 'new' || session.question !== null) return
    return askSideQuestion(session, question)
  })

  ipcMain.handle('session.answerQuestion', (_, sessionId: string, start: boolean) => {
    const session = sessions.get(sessionId)
    if (!session || session.question === null) return
    const prompt = session.question
    session.question = null
    if (!start) return changed()
    session.resumeId = null
    setItem(session, { id: randomUUID(), kind: 'info', text: 'A new conversation started.' })
    send(sessionId, prompt)
  })

  ipcMain.handle(
    'session.answer',
    (_, sessionId: string, itemId: string, allow: boolean, answers?: Record<string, string>) =>
      sessions.get(sessionId)?.process?.answer(itemId, allow, answers)
  )

  ipcMain.handle('session.stop', (_, sessionId: string) => sessions.get(sessionId)?.process?.stop())

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })

  window.webContents.on('will-navigate', (event) => {
    if (event.url !== window.webContents.getURL()) event.preventDefault()
  })

  updateAlerts(stateEvent())
  loadModels(app.getPath('userData'), terminal)
    .then((loaded) => {
      models.claude = loaded
      applyDefaults()
      emit(stateEvent())
    })
    .catch(console.error)
  codex
    .loadModels(terminal)
    .then((loaded) => {
      models.codex = loaded
      codexProblem = loaded.length ? null : 'failed'
      applyDefaults()
    })
    .catch((error) => {
      console.error(error)
      codexProblem = error instanceof codex.CodexMissing ? 'missing' : 'failed'
    })
    .then(() => emit(stateEvent()))
  loadAgentOptions()
  updateAllUsage()

  window.loadURL(process.env.ELECTRON_RENDERER_URL ?? 'anvil://app/index.html')
})
