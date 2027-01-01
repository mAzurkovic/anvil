import { ipcMain } from 'electron'
import { resolve } from 'node:path'
import { fileTools } from '../shared/files'
import { requestNames, type Requests } from '../shared/requests'
import { agents } from './agents'
import { shortPath } from './agents/changes'
import { findCommands, sideQuestionCommand } from './agents/completions'
import { answerCloseQuestion, askToCloseSession, askToCloseWorkspace } from './closing'
import { isFile, namedPath, readContent } from './files'
import { expandHome, isDirectory, listFolder } from './folders'
import { defaults, lacksEffort, lacksMode } from './options'
import {
  answerNewConversation, answerQuestions, applyDefaults, askSideQuestion, send, setOptions
} from './sessions'
import {
  addPicture, addSession, addWorkspace, current, changed, nameOf, removeItems, sessions, sessionsOf, setTheme,
  stateEvent, updateAgentOptions, workspaces
} from './state'
import { updateAllUsage } from './usage'

const requests: Requests = {
  getState: stateEvent,

  createWorkspace() {
    current.front = [...workspaces.values()].find(({ folder }) => !folder) ?? addWorkspace(null)
    changed()
  },

  renameWorkspace(workspaceId, newName) {
    const workspace = workspaces.get(workspaceId)
    if (!workspace) return
    const name = newName.trim()
    if (name && name !== nameOf(workspace)) workspace.name = name
    changed()
  },

  setWorkspaceColor(workspaceId, color) {
    const workspace = workspaces.get(workspaceId)
    if (!workspace) return
    workspace.color = color
    changed()
  },

  moveWorkspace(workspaceId, step) {
    const order = [...workspaces.values()]
    const from = order.findIndex(({ id }) => id === workspaceId)
    const to = from + step
    if (from < 0 || !order[to]) return
    ;[order[from], order[to]] = [order[to], order[from]]
    workspaces.clear()
    for (const workspace of order) workspaces.set(workspace.id, workspace)
    changed()
  },

  closeWorkspace(workspaceId) {
    const workspace = workspaces.get(workspaceId)
    if (workspace && !current.closeQuestion) askToCloseWorkspace(workspace)
  },

  createSession(workspaceId = current.front.id) {
    const workspace = workspaces.get(workspaceId)
    if (!workspace || current.closeQuestion) return
    current.front = workspace
    const unsent = sessionsOf(workspace).find(({ state }) => state === 'new')
    workspace.front = unsent?.id ?? addSession(workspace.id, workspace.folder)
    changed()
    // The user can have changed the settings of the agents.
    updateAgentOptions(true)
  },

  renameSession(sessionId, title) {
    const session = sessions.get(sessionId)
    const newTitle = title.trim()
    if (!session || !newTitle) return
    session.title = newTitle
    changed()
  },

  showSession(sessionId) {
    const session = sessions.get(sessionId)
    if (!session || current.closeQuestion) return
    current.front = workspaces.get(session.workspaceId)!
    current.front.front = sessionId
    changed()
  },

  closeSession(sessionId = current.front.front) {
    const session = sessions.get(sessionId)
    if (session && !current.closeQuestion) askToCloseSession(session)
  },

  answerCloseQuestion,

  listFolder(sessionId, path, base) {
    const session = sessions.get(sessionId)
    return listFolder(session?.folder ?? null, path, base)
  },

  async selectFolder(sessionId, folder) {
    const session = sessions.get(sessionId)
    if (session?.state !== 'new' || !folder) return
    const target = resolve(expandHome(folder))
    if (!(await isDirectory(target))) return
    session.folder = target
    changed()
  },

  setOptions(sessionId, patch) {
    const session = sessions.get(sessionId)
    if (session) return setOptions(session, patch)
  },

  setDefaults(patch) {
    Object.assign(defaults, patch)
    if ('model' in patch && lacksEffort(defaults)) defaults.effort = null
    if (('agent' in patch || 'model' in patch) && lacksMode(defaults)) defaults.mode = null
    applyDefaults()
    changed()
  },

  setTheme(theme) {
    setTheme(theme)
    changed()
  },

  setSound(on) {
    current.sound = on
    changed()
  },

  updateUsage: updateAllUsage,

  loadItems: (sessionId) => [...(sessions.get(sessionId)?.items.values() ?? [])],

  async findFile(sessionId, itemId, name) {
    const session = sessions.get(sessionId)
    const item = session?.items.get(itemId)
    if (!session?.folder || item?.kind !== 'text') return
    const path = namedPath(item.text, name, session.folder)
    if (path && (await isFile(path))) return shortPath(path, session.folder)
  },

  readFile(sessionId, itemId, name = '') {
    const session = sessions.get(sessionId)
    const item = session?.items.get(itemId)
    if (!session?.folder) return
    if (item?.kind === 'text') {
      const path = namedPath(item.text, name, session.folder)
      return path ? readContent(path) : undefined
    }
    if (item?.kind !== 'tool') return
    if (item.summary && fileTools.includes(item.name)) {
      return readContent(resolve(session.folder, item.summary))
    }
  },

  async complete(sessionId, word) {
    const session = sessions.get(sessionId)
    if (!session || (!session.folder && word[0] === '@')) return []
    const canAskSideQuestion = Boolean(agents[session.agent].supportsSideQuestions) && session.state !== 'new'
    const found = await agents[session.agent].complete(session.folder ?? undefined, word, canAskSideQuestion)
    if (word[0] !== '/' || !canAskSideQuestion) return found
    const side = findCommands([sideQuestionCommand], word.slice(1))
    if (!side.length || found.some(({ text }) => text === side[0].text)) return found
    return [...side, ...found]
  },

  addPicture,

  send: (sessionId, text, pictures = []) => send(sessionId, { text, pictures }),

  askSideQuestion(sessionId, question) {
    const session = sessions.get(sessionId)
    if (!session?.folder || !agents[session.agent].supportsSideQuestions) return
    if (session.state === 'new' || session.question !== null) return
    return askSideQuestion(session, question)
  },

  answer: (sessionId, itemId, allow) => sessions.get(sessionId)?.process?.answer(itemId, allow),

  answerQuestions(sessionId, replies) {
    const session = sessions.get(sessionId)
    if (session) answerQuestions(session, replies)
  },

  answerQuestion(sessionId, start) {
    const session = sessions.get(sessionId)
    if (session) answerNewConversation(session, start)
  },

  stop: (sessionId) => sessions.get(sessionId)?.process?.stop(),

  removeNotice(sessionId, itemId) {
    const session = sessions.get(sessionId)
    if (session?.items.get(itemId)?.kind === 'notice') removeItems(session, [itemId])
  }
}

export function handleRequests() {
  const handlers = requests as unknown as Record<string, (...args: unknown[]) => unknown>
  for (const name of requestNames) ipcMain.handle(name, (_, ...args) => handlers[name](...args))
  ipcMain.on('theme', (event) => {
    event.returnValue = current.theme
  })
}
