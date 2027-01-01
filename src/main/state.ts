import { app, dialog, nativeTheme } from 'electron'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { colors } from '../shared/colors'
import { inboxState } from '../shared/states'
import { themes } from '../shared/themes'
import { noPlan, type AgentProcess } from './agents/agent'
import { dataFolder } from './environment'
import { emit } from './events'
import { needOf } from './need'
import { defaults, listModels, loadAgentOptions, noOptions, shownOptions } from './options'
import { openStorage, type SavedItem, type SavedSession, type SavedWorkspace } from './storage'

export interface OpenSession extends Omit<Session, 'options' | 'workingSince' | 'need'>, SavedSession {
  state: 'new' | 'working' | 'ready'
  items: Map<string, Item>
  process: AgentProcess | null
  turnStartedAt?: number
  backgroundEnd?: NodeJS.Timeout
}

export const defaultTitle = 'New session'
export const workspaces = new Map<string, SavedWorkspace>()
export const sessions = new Map<string, OpenSession>()
const unsavedPictures = new Map<string, Uint8Array<ArrayBuffer>>()
const noUsage: Usage = { ...noPlan, updatedAt: null, failed: false }

interface AppState extends Pick<StateEvent, 'problems' | 'sound' | 'usage' | 'saveError' | 'closeQuestion'> {
  front: SavedWorkspace
  theme: string
  quitting: boolean
}

export const current = {
  sound: true,
  problems: { claude: null, codex: null, antigravity: null },
  usage: { claude: noUsage, codex: noUsage, antigravity: noUsage },
  saveError: null,
  closeQuestion: null,
  quitting: false
} as unknown as AppState

let storage: ReturnType<typeof openStorage>

export function addWorkspace(folder: string | null) {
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

export function addSession(workspaceId: string, folder: string | null) {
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

export function sessionsOf(workspace: SavedWorkspace) {
  return [...sessions.values()].filter(({ workspaceId }) => workspaceId === workspace.id)
}

export function stateOf({ state, question, items }: OpenSession) {
  const asks = [...items.values()].some(
    (item) => item.kind === 'approval' && item.answer === null && item.blocking !== false
  )
  return asks || question !== null ? 'needs' : state
}

export function nameOf({ name, folder }: SavedWorkspace) {
  if (name) return name
  return folder ? basename(folder) || folder : 'New workspace'
}

function shortFolder(folder: string | null) {
  const home = homedir()
  return folder && `${folder}/`.startsWith(`${home}/`) ? `~${folder.slice(home.length)}` : folder
}

export function frontSession() {
  return sessions.get(current.front.front)!
}

function shownSession(session: OpenSession): Session {
  const shown: Session = {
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
    options: shownOptions(session),
    need: null
  }
  return inboxState(shown) ? { ...shown, need: needOf(session.items, session.question) } : shown
}

export function stateEvent(): StateEvent {
  return {
    type: 'state',
    workspaces: [...workspaces.values()].map((workspace) => ({
      id: workspace.id,
      name: nameOf(workspace),
      color: workspace.color,
      front: workspace.front
    })),
    sessions: [...sessions.values()].map(shownSession),
    models: {
      claude: listModels('claude'),
      codex: listModels('codex'),
      antigravity: listModels('antigravity')
    },
    problems: current.problems,
    defaults: { ...shownOptions(defaults), ...defaults },
    sound: current.sound,
    claudeModel: shownOptions(noOptions).modelName,
    usage: current.usage,
    front: current.front.front,
    saveError: current.saveError,
    closeQuestion: current.closeQuestion
  }
}

export function setTheme(value?: string) {
  const selected = themes.find((known) => known.value === value) ?? themes[0]
  current.theme = selected.value
  nativeTheme.themeSource = selected.scheme
}

export function openSavedData() {
  const file = join(dataFolder, app.isPackaged ? 'anvil.db' : 'anvil-dev.db')
  try {
    storage = openStorage(file)
    const saved = storage.load()
    Object.assign(defaults, saved.defaults)
    setTheme(saved.theme)
    current.sound = saved.sound
    for (const { inFront, ...workspace } of saved.workspaces) {
      workspace.color = colors.find(({ old }) => old === workspace.color)?.value ?? workspace.color
      workspaces.set(workspace.id, workspace)
      if (inFront) current.front = workspace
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
    current.front ??= addWorkspace(null)
    return true
  } catch (error) {
    dialog.showErrorBox('Anvil cannot read its saved data', `${(error as Error).message}\n\n${file}`)
    return false
  }
}

export function showState() {
  emit(stateEvent())
}

function save(write: () => void) {
  try {
    write()
  } catch (error) {
    console.error(error)
    if (current.saveError) return
    current.saveError = (error as Error).message
    showState()
  }
}

function saveState(items?: SavedItem[]) {
  const { front, sound, theme } = current
  save(() =>
    storage.saveState({ workspaces: workspaces.values(), sessions: sessions.values(), front, defaults, sound, theme, items })
  )
}

export function updateAgentOptions(again = false) {
  loadAgentOptions([frontSession(), defaults, noOptions], showState, again)
}

export function changed() {
  frontSession().unread = false
  saveState()
  showState()
  updateAgentOptions()
}

export function setItem(session: OpenSession, item: Item) {
  session.items.set(item.id, item)
  save(() => storage.saveItem(session.id, item))
  emit({ type: 'item', sessionId: session.id, item })
}

export function addLine(session: OpenSession, kind: 'info' | 'notice', text: string) {
  setItem(session, { id: randomUUID(), kind, text })
}

export function removeItems(session: OpenSession, ids: string[]) {
  for (const id of ids) {
    session.items.delete(id)
    save(() => storage.deleteItem(session.id, id))
  }
  emit({ type: 'items', sessionId: session.id, items: [...session.items.values()] })
}

export function addPicture(data: Uint8Array<ArrayBuffer>) {
  const id = randomUUID()
  unsavedPictures.set(id, data)
  return id
}

export function loadPicture(id: string) {
  return unsavedPictures.get(id) ?? storage.loadPicture(id)
}

export function savePictures(sessionId: string, ids: string[] = []) {
  for (const id of ids) {
    const data = unsavedPictures.get(id)
    if (!data) continue
    save(() => {
      storage.savePicture(sessionId, id, data)
      unsavedPictures.delete(id)
    })
  }
}

// After an earlier save failed, this saves everything again.
export function closeSavedData() {
  if (current.saveError) {
    const items = [...sessions.values()].flatMap(({ id, items }) =>
      [...items.values()].map((item) => ({ sessionId: id, item }))
    )
    saveState(items)
    for (const { sessionId, item } of items) {
      if (item.kind === 'user') savePictures(sessionId, item.pictures)
    }
  }
  storage.close()
}
