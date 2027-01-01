import { app } from 'electron'
import { stripVTControlCharacters } from 'node:util'
import { terminal } from '../../environment'
import type { Terminal } from '../../terminal'
import { killAfterTimeout, startProcess } from '../processes'
import type { Message } from './protocol'

const REPLY_TIMEOUT_MS = 60_000
const MAX_ERROR_CHARACTERS = 2000
const METHOD_NOT_FOUND = -32601

export const AUTH_REQUIRED = -32000
export const SESSION_NOT_FOUND = -32002

export class AntigravityMissing extends Error {
  constructor() {
    super(
      'Antigravity needs agy, which is not installed. Install Antigravity CLI, then quit Anvil and open it again.'
    )
  }
}

export class AntigravitySignedOut extends Error {
  constructor(message = 'Sign in to Antigravity: run `agy` in the terminal.') {
    super(message)
  }
}

export class Refusal extends Error {
  readonly code?: number
  constructor(message: string, code?: number) {
    super(message)
    this.code = code
  }
}

function binaryOf(found: Terminal | undefined) {
  const file = found ? found.antigravity : (process.env.ANVIL_ANTIGRAVITY_PATH ?? 'agy')
  if (!file) throw new AntigravityMissing()
  return file
}

export function connect(
  found: Terminal | undefined,
  onMessage: (message: Message) => void = () => {},
  onExit: (error: Error) => void = () => {}
) {
  const file = binaryOf(found)
  const child = startProcess(
    { command: file, args: ['acp'], cwd: '/', env: found?.env ?? process.env },
    ({ stdin }) => stdin?.end()
  )
  const replies = new Map<
    number,
    { resolve: (result: any) => void; reject: (error: Error) => void }
  >()
  let requestCount = 1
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
    if (message.error) reply?.reject(new Refusal(message.error.message, message.error.code))
    else reply?.resolve(message.result)
  }

  function write(message: object) {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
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
    end(error.code === 'ENOENT' ? new AntigravityMissing() : error)
  )
  child.on('close', () =>
    end(new Error(`Antigravity stopped.\n${stripVTControlCharacters(errors)}`.trim()))
  )

  const clientInfo = { name: 'anvil', version: app.getVersion() }

  return {
    ready: request('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo }),
    request,
    notify: (method: string, params: object) => write({ method, params }),
    respond: (id: number | string, result: object) => write({ id, result }),
    refuse: (id: number | string, message: string) =>
      write({ id, error: { code: METHOD_NOT_FOUND, message } }),
    close() {
      if (failure) return
      child.stdin.end()
      killAfterTimeout(child)
    }
  }
}

export type Connection = ReturnType<typeof connect>

export async function ask<T>(question: (antigravity: Connection) => Promise<T>) {
  const antigravity = connect(await terminal)
  const timer = setTimeout(antigravity.close, REPLY_TIMEOUT_MS)
  try {
    await antigravity.ready
    return await question(antigravity)
  } finally {
    clearTimeout(timer)
    antigravity.close()
  }
}

export async function runCommand(args: string[]): Promise<string> {
  const found = await terminal
  const file = binaryOf(found)
  return new Promise((resolve, reject) => {
    const child = startProcess(
      { command: file, args, cwd: '/', env: found?.env ?? process.env },
      (process) => process.kill()
    )
    let output = ''
    let errors = ''
    let settled = false
    const timer = setTimeout(() => {
      killAfterTimeout(child)
      child.kill()
      finish(new Error('Antigravity did not reply in time.'))
    }, REPLY_TIMEOUT_MS)

    function finish(error?: Error) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) reject(error)
      else resolve(output)
    }

    child.stdin.end()
    child.stdout.setEncoding('utf8').on('data', (text) => {
      output += text
    })
    child.stderr.setEncoding('utf8').on('data', (text) => {
      errors = (errors + text).slice(-MAX_ERROR_CHARACTERS)
    })
    child.on('error', (error: NodeJS.ErrnoException) =>
      finish(error.code === 'ENOENT' ? new AntigravityMissing() : error)
    )
    child.on('close', (code) => {
      const cleaned = stripVTControlCharacters(errors || output).trim()
      if (code === 0) return finish()
      if (/sign in|auth|login/i.test(cleaned)) return finish(new AntigravitySignedOut(cleaned))
      finish(new Error(cleaned || 'Antigravity stopped with an error.'))
    })
  })
}
