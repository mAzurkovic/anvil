import { app } from 'electron'
import { terminal } from '../../environment'
import type { Terminal } from '../../terminal'
import { connectRpc, RpcError } from '../rpc'
import type { Message } from './protocol'

const REPLY_TIMEOUT_MS = 60_000

export class CodexMissing extends Error {
  constructor() {
    super(
      'ChatGPT needs Codex, which is not installed. Install Codex, then quit Anvil and open it again.'
    )
  }
}

export { RpcError as Refusal }

export function connect(
  found: Terminal | undefined,
  onMessage?: (message: Message) => void,
  onExit?: (error: Error) => void
) {
  const command = found ? found.codex : (process.env.ANVIL_CODEX_PATH ?? 'codex')
  if (!command) throw new CodexMissing()
  const rpc = connectRpc<Message>({
    command,
    args: ['app-server'],
    env: found?.env,
    label: 'ChatGPT',
    onMissing: () => new CodexMissing(),
    onMessage,
    onExit
  })
  const clientInfo = { name: 'anvil', title: 'Anvil', version: app.getVersion() }
  const capabilities = { experimentalApi: true, requestAttestation: false }
  return {
    ...rpc,
    ready: rpc.request('initialize', { clientInfo, capabilities }).then(() => rpc.notify('initialized'))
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
