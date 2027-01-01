import { dataFolder, terminal } from '../../environment'
import { completeFiles, createCommandCache, findCommands, type Command } from '../completions'
import { connect } from './connection'
import type { AvailableCommand, Message, SessionReply, SessionUpdate } from './protocol'

const REQUEST_TIMEOUT_MS = 60_000
const COMMANDS_WAIT_MS = 5_000

function toCommands(list: AvailableCommand[]): Command[] {
  return list.map(({ name, description = '', input }) => ({
    name,
    description,
    argumentHint: input?.hint ?? ''
  }))
}

async function fetchCommands(cwd: string): Promise<Command[]> {
  const received = Promise.withResolvers<Command[]>()
  received.promise.catch(() => {})
  const onMessage = (message: Message) => {
    if (message.method !== 'session/update') return
    const update = (message.params as { update?: SessionUpdate } | undefined)?.update
    if (update?.sessionUpdate === 'available_commands_update') {
      received.resolve(toCommands(update.availableCommands ?? []))
    }
  }
  const antigravity = connect(await terminal, onMessage, (error) => received.reject(error))
  const requestTimer = setTimeout(antigravity.close, REQUEST_TIMEOUT_MS)
  let sessionId: string | undefined
  try {
    await antigravity.ready
    const reply = await antigravity.request<SessionReply>('session/new', { cwd, mcpServers: [] })
    sessionId = reply.sessionId
    const waitTimer = setTimeout(() => received.resolve([]), COMMANDS_WAIT_MS)
    try {
      return await received.promise
    } finally {
      clearTimeout(waitTimer)
    }
  } finally {
    if (sessionId) await antigravity.request('session/close', { sessionId }).catch(() => {})
    clearTimeout(requestTimer)
    antigravity.close()
  }
}

const cache = createCommandCache(fetchCommands)

export function rememberCommands(cwd: string, availableCommands: AvailableCommand[]) {
  if (availableCommands.length) cache.remember(cwd, toCommands(availableCommands))
}

export function warmCommands(folder?: string) {
  const cwd = folder ?? dataFolder
  if (cache.peek(cwd)) return
  cache.get(cwd).catch(() => {})
}

export async function complete(folder: string | undefined, word: string): Promise<Completion[]> {
  if (word[0] === '@') return completeFiles(folder, word)
  if (word[0] !== '/') return []
  const cwd = folder ?? dataFolder
  try {
    const commands = await cache.get(cwd)
    const list = commands.length ? commands : (cache.peek(dataFolder) ?? [])
    return findCommands(list, word.slice(1), '/')
  } catch (error) {
    console.error(error)
    const fallback = cache.peek(dataFolder)
    return fallback ? findCommands(fallback, word.slice(1), '/') : []
  }
}
