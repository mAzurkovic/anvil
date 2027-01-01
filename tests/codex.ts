import type { Socket } from 'node:net'
import { createInterface } from 'node:readline'

const efforts = (levels: string[]) => levels.map((reasoningEffort) => ({ reasoningEffort }))

export const readOnly = { type: 'readOnly', networkAccess: false }
export const workspaceWrite = {
  type: 'workspaceWrite',
  writableRoots: [] as string[],
  networkAccess: false,
  excludeTmpdirEnvVar: false,
  excludeSlashTmp: false
}

export const codexModels = [
  {
    model: 'gpt-sol',
    displayName: 'GPT-6.1 Sol',
    supportedReasoningEfforts: efforts(['low', 'medium', 'high', 'ultra']),
    defaultReasoningEffort: 'medium'
  },
  {
    model: 'gpt-luna',
    displayName: 'GPT-6.1 Luna',
    supportedReasoningEfforts: efforts(['low', 'high']),
    defaultReasoningEffort: 'low'
  }
]

type Reply = object | Promise<object>
type Params = Record<string, any>

export class FakeCodex {
  sessionPid?: number
  args: string[][] = []
  requests: { method: string; params: Params }[] = []
  answers: { id: number; result?: object; error?: object }[] = []
  models = codexModels
  skills: { name: string; description: string; shortDescription?: string; enabled?: boolean }[] = [
    { name: 'factory', description: 'Run software factory' },
    { name: 'my-ship', description: 'Check, then ship' },
    { name: 'ship', description: 'Ship the workspace', shortDescription: 'Short ship description' },
    { name: 'disabled-skill', description: 'Should not show', enabled: false }
  ]
  settings: Params = {
    model: 'gpt-sol',
    approvalPolicy: 'on-request',
    approvalsReviewer: 'user',
    sandboxPolicy: readOnly,
    collaborationMode: { mode: 'default' }
  }
  replies: Record<string, (params: Params) => Reply> = {
    initialize: () => ({}),
    'model/list': () => ({ data: this.models, nextCursor: null }),
    'skills/list': ({ cwds }) => ({ data: [{ cwd: cwds?.[0] ?? '/', skills: this.skills }] }),
    'config/read': () => ({ config: {} }),
    'account/read': () => ({ account: { type: 'apiKey' }, requiresOpenaiAuth: true }),
    'thread/start': ({ cwd }) => this.openThread('thread-1', cwd),
    'thread/resume': ({ threadId }) => this.openThread(threadId, '/'),
    'thread/settings/update': ({ threadId, ...settings }) => {
      this.applySettings(settings)
      return {}
    },
    'turn/start': () => {
      const id = (this.turn ??= `turn-${++this.turnCount}`)
      setImmediate(() => this.beginTurn(id))
      return { turn: { id } }
    },
    'turn/interrupt': () => ({})
  }
  turn?: string
  private begun?: string
  private turnCount = 0
  private requestCount = 100
  private sockets = new Set<Socket>()
  private socket?: Socket

  connect(socket: Socket) {
    let processId: number
    this.sockets.add(socket)
    socket.on('error', () => {})
    socket.on('close', () => this.sockets.delete(socket))
    createInterface({ input: socket }).on('error', () => {}).on('line', async (line) => {
      const { pid, args, id, method, params, result, error } = JSON.parse(line)
      if (pid) {
        processId = pid
        this.args.push(args)
        return
      }
      if (!method) return this.answers.push({ id, result, error })
      if (id === undefined) return
      if (method.startsWith('thread/') || method.startsWith('turn/')) {
        this.socket = socket
        this.sessionPid = processId
      }
      this.requests.push({ method, params })
      const write = (reply: object) => socket.write(JSON.stringify({ id, ...reply }) + '\n')
      try {
        write({ result: await this.replies[method](params) })
      } catch (failure) {
        write({ error: { code: -32600, message: (failure as Error).message } })
      }
    })
  }

  sent(method: string) {
    return this.requests.filter((request) => request.method === method).map(({ params }) => params)
  }

  get prompts() {
    return this.sent('turn/start').map(({ input }) => input.at(-1).text)
  }

  refuse(method: string, message: string) {
    this.replies[method] = () => {
      throw new Error(message)
    }
  }

  openThread(id: string, cwd: string) {
    const { sandboxPolicy: sandbox, ...settings } = this.settings
    Object.assign(this.settings, { cwd })
    return { ...settings, thread: { id }, cwd, sandbox, reasoningEffort: 'medium' }
  }

  applySettings(settings: Params) {
    Object.assign(this.settings, settings)
    const threadSettings = { ...this.settings }
    // After the reply, so that Anvil has saved the change when it shows it.
    setImmediate(() => this.notify('thread/settings/updated', { threadSettings }))
  }

  write(message: object) {
    this.socket!.write(JSON.stringify(message) + '\n')
  }

  notify(method: string, params: Params) {
    this.write({ method, params: { threadId: 'thread-1', turnId: this.turn, ...params } })
  }

  request(method: string, params: Params) {
    const id = this.requestCount++
    this.write({ id, method, params: { threadId: 'thread-1', turnId: this.turn, ...params } })
    return id
  }

  beginTurn(id: string) {
    if (this.begun === id) return
    this.begun = id
    this.notify('turn/started', { turn: { id } })
  }

  startItem(item: Params, params: Params = {}) {
    this.notify('item/started', { item, ...params })
  }

  completeItem(item: Params, params: Params = {}) {
    this.notify('item/completed', { item, ...params })
  }

  end(error: Params | null = null) {
    const id = this.turn
    if (id) this.beginTurn(id)
    this.turn = undefined
    this.notify('turn/completed', { turn: { id, error } })
  }

  say(text: string) {
    this.completeItem({ type: 'agentMessage', id: `message-${this.requestCount++}`, text })
  }

  answer(text: string) {
    this.say(text)
    this.end()
  }

  exit(code: number, stderr = '') {
    this.write({ exit: code, stderr })
  }

  hang() {
    this.write({ hang: true })
  }

  close() {
    for (const socket of this.sockets) socket.destroy()
  }
}
