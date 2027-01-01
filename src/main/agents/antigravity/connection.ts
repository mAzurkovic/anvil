import { app } from 'electron'
import { execFile } from 'node:child_process'
import { promisify, stripVTControlCharacters } from 'node:util'
import { terminal } from '../../environment'
import type { Terminal } from '../../terminal'
import { connectRpc, RpcError } from '../rpc'
import type { Message } from './protocol'

const REPLY_TIMEOUT_MS = 60_000
const execFileAsync = promisify(execFile)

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

export { RpcError as Refusal }

function binaryOf(found: Terminal | undefined) {
  const file = found ? found.antigravity : (process.env.ANVIL_ANTIGRAVITY_PATH ?? 'agy')
  if (!file) throw new AntigravityMissing()
  return file
}

export function connect(
  found: Terminal | undefined,
  onMessage?: (message: Message) => void,
  onExit?: (error: Error) => void
) {
  const rpc = connectRpc<Message>({
    command: binaryOf(found),
    args: ['acp'],
    env: found?.env,
    label: 'Antigravity',
    jsonrpc: true,
    onMissing: () => new AntigravityMissing(),
    onMessage,
    onExit
  })
  return {
    ...rpc,
    ready: rpc.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: { elicitation: { form: {} } },
      clientInfo: { name: 'anvil', version: app.getVersion() }
    })
  }
}

export type Connection = ReturnType<typeof connect>

export async function ask<T>(
  question: (antigravity: Connection) => Promise<T>,
  onMessage?: (message: Message) => void
) {
  const antigravity = connect(await terminal, onMessage)
  const timer = setTimeout(antigravity.close, REPLY_TIMEOUT_MS)
  try {
    await antigravity.ready
    return await question(antigravity)
  } finally {
    clearTimeout(timer)
    antigravity.close()
  }
}

export async function runCommand(args: string[]) {
  const found = await terminal
  try {
    const { stdout } = await execFileAsync(binaryOf(found), args, {
      cwd: '/',
      env: found?.env ?? process.env,
      timeout: REPLY_TIMEOUT_MS
    })
    return stdout
  } catch (error) {
    const failure = error as NodeJS.ErrnoException & { stderr?: string; stdout?: string }
    if (failure.code === 'ENOENT') throw new AntigravityMissing()
    const output = stripVTControlCharacters(failure.stderr || failure.stdout || failure.message).trim()
    if (/sign in|auth|login/i.test(output)) throw new AntigravitySignedOut(output)
    throw new Error(output || 'Antigravity stopped with an error.')
  }
}
