import { stripVTControlCharacters } from 'node:util'
import { killAfterTimeout, startProcess } from './processes'

const MAX_ERROR_CHARACTERS = 2000
const METHOD_NOT_FOUND = -32601

export class RpcError extends Error {
  readonly code?: number
  constructor(message: string, code?: number) {
    super(message)
    this.code = code
  }
}

interface RpcOptions<Message> {
  command: string
  args: string[]
  env?: NodeJS.ProcessEnv
  label: string
  jsonrpc?: boolean
  onMissing: () => Error
  onMessage?: (message: Message) => void
  onExit?: (error: Error) => void
}

export function connectRpc<Message>({
  command,
  args,
  env,
  label,
  jsonrpc = false,
  onMissing,
  onMessage = () => {},
  onExit = () => {}
}: RpcOptions<Message>) {
  const child = startProcess({ command, args, cwd: '/', env: env ?? process.env }, ({ stdin }) =>
    stdin?.end()
  )
  const replies = new Map<number, { resolve: (result: unknown) => void; reject: (error: Error) => void }>()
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
    let message: { id?: number; method?: string; result?: unknown; error?: { message: string; code?: number } }
    try {
      message = JSON.parse(line)
    } catch (error) {
      return console.error(error)
    }
    if (message.method) return onMessage(message as Message)
    const reply = message.id !== undefined ? replies.get(message.id) : undefined
    if (message.id !== undefined) replies.delete(message.id)
    if (message.error) reply?.reject(new RpcError(message.error.message, message.error.code))
    else reply?.resolve(message.result)
  }

  function write(message: object) {
    child.stdin.write(`${JSON.stringify(jsonrpc ? { jsonrpc: '2.0', ...message } : message)}\n`)
  }

  function request<T>(method: string, params: object) {
    return new Promise<T>((resolve, reject) => {
      if (failure) return reject(failure)
      const id = requestCount++
      replies.set(id, { resolve: resolve as (result: unknown) => void, reject })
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
    end(error.code === 'ENOENT' ? onMissing() : error)
  )
  child.on('close', () =>
    end(new Error(`${label} stopped.\n${stripVTControlCharacters(errors)}`.trim()))
  )

  return {
    request,
    notify: (method: string, params?: object) => write(params ? { method, params } : { method }),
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
