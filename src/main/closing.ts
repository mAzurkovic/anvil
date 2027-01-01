import { randomUUID } from 'node:crypto'
import { agents } from './agents'
import { closeOpenItems } from './sessions'
import {
  addLine, addWorkspace, current, changed, closeSavedData, nameOf, sessions, sessionsOf, showState, stateOf,
  workspaces, type OpenSession
} from './state'
import type { SavedWorkspace } from './storage'

let onConfirm = () => {}

export function countWorking(list: OpenSession[]) {
  return list.filter(({ state }) => state === 'working').length
}

export function agentsIn(count: number) {
  return count === 1 ? '1 agent' : `${count} agents`
}

function neighbor<T>(list: T[], item: T): T | undefined {
  const index = list.indexOf(item)
  return list[index + 1] ?? list[index - 1]
}

export function askToClose(question: Omit<CloseQuestion, 'id'>, confirm: () => void) {
  if (current.closeQuestion) return
  current.closeQuestion = { id: randomUUID(), ...question }
  onConfirm = confirm
  showState()
}

export function answerCloseQuestion(id: string, confirmed: boolean) {
  if (current.closeQuestion?.id !== id) return
  current.closeQuestion = null
  if (confirmed) onConfirm()
  else showState()
}

function closeWorkspace(workspace: SavedWorkspace) {
  const closed = sessionsOf(workspace)
  const { folder } = sessions.get(workspace.front)!
  const next = neighbor([...workspaces.values()], workspace)
  workspaces.delete(workspace.id)
  for (const { id } of closed) sessions.delete(id)
  if (current.front === workspace) current.front = next ?? addWorkspace(folder)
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

export function askToCloseWorkspace(workspace: SavedWorkspace) {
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
}

export function askToCloseSession(session: OpenSession) {
  if (session.state !== 'working') return closeSession(session)
  askToClose(
    {
      title: 'Stop the agent and close?',
      text: `"${session.title}" is still working.\nIts chat will be deleted.`,
      button: 'Stop and close'
    },
    () => closeSession(session)
  )
}

export function saveBeforeQuit() {
  for (const session of sessions.values()) {
    if (!['working', 'needs'].includes(stateOf(session)) && !session.background.length) continue
    session.unread = true
    closeOpenItems(session)
    if (session.state !== 'working') continue
    addLine(session, 'info', `Anvil quit before ${agents[session.agent].name} finished.`)
  }
  changed()
  closeSavedData()
}
