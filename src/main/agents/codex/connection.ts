import { app } from 'electron'
import { stripVTControlCharacters } from 'node:util'
import { terminal } from '../../environment'
import type { Terminal } from '../../terminal'
import { killAfterTimeout, startProcess } from '../processes'
import type { Message } from './protocol'

const REPLY_TIMEOUT_MS = 60_000
const MAX_ERROR_CHARACTERS = 2000
const METHOD_NOT_FOUND = -32601

export class CodexMissing extends Error {
  constructor() {
    super(
      'ChatGPT needs Codex, which is not installed. Install Codex, then quit Anvil and open it again.'
    )
  }
}

export class Refusal extends Error {}

export function connect(
  found: Terminal | undefined,
  onMessage: (message: Message) => void = () => {},
  onExit: (error: Error) => void = () => {}
) {
  const file = found ? found.codex : (process.env.ANVIL_CODEX_PATH ?? 'codex')
  if (!file) throw new CodexMissing()
  const child = startProcess(
    { command: file, args: ['app-server'], cwd: '/', env: found?.env ?? process.env },
    ({ stdin }) => stdin?.end()
  )
  const replies = new Map<number, { resolve: (result: any) => void; reject: (error: Error) => void }>()
  let requestCount = 0
  let unread = ''
  let errors = ''
  let failure: Error | undefined

  function end(error: Error) {
    if (failure) return
    failure = error
    for (const { reject } of replies.values()) reject(error)
    onExit(error)
  }

  function receive(line: string) {
    let message
    try {
      message = JSON.parse(line)
    } catch (error) {
      return console.error(error)
    }
    if (message.method) return onMessage(message)
    const reply = replies.get(message.id)
    replies.delete(message.id)
    if (message.error) reply?.reject(new Refusal(message.error.message))
    else reply?.resolve(message.result)
  }

  function write(message: object) {
    child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  function request<T>(method: string, params: object) {
    return new Promise<T>((resolve, reject) => {
      if (failure) return reject(failure)
      const id = requestCount++
      replies.set(id, { resolve, reject })
      write({ id, method, params })
    })
  }

  child.stdin.on('error', console.error)
  child.stdout.setEncoding('utf8').on('data', (text) => {
    const lines = (unread + text).split('\n')
    unread = lines.pop()!
    lines.filter(Boolean).forEach(receive)
  })
  child.stderr.setEncoding('utf8').on('data', (text) => {
    errors = (errors + text).slice(-MAX_ERROR_CHARACTERS)
  })
  child.on('error', (error: NodeJS.ErrnoException) =>
    end(error.code === 'ENOENT' ? new CodexMissing() : error)
  )
  child.on('close', () =>
    end(new Error(`ChatGPT stopped.\n${stripVTControlCharacters(errors)}`.trim()))
  )

  const clientInfo = { name: 'anvil', title: 'Anvil', version: app.getVersion() }
  const capabilities = { experimentalApi: true, requestAttestation: false }

  return {
    ready: request('initialize', { clientInfo, capabilities }).then(() =>
      write({ method: 'initialized' })
    ),
    request,
    respond: (id: Message['id'], result: object) => write({ id, result }),
    refuse: (id: Message['id'], message: string) =>
      write({ id, error: { code: METHOD_NOT_FOUND, message } }),
    close() {
      if (failure) return
      child.stdin.end()
      killAfterTimeout(child)
    }
  }
}

export type Connection = ReturnType<typeof connect>

export async function ask<T>(question: (codex: Connection) => Promise<T>) {
  const codex = connect(await terminal)
  const timer = setTimeout(codex.close, REPLY_TIMEOUT_MS)
  try {
    await codex.ready
    return await question(codex)
  } finally {
    clearTimeout(timer)
    codex.close()
  }
}
