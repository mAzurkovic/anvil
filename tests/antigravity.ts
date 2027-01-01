import type { Socket } from 'node:net'
import { createInterface } from 'node:readline'

interface FakeModel {
  value: string
  name: string
  efforts: { value: string; name: string }[]
  defaultEffort: string | null
}

const effort = (value: string, name: string) => ({ value, name })

export const antigravityModels: FakeModel[] = [
  {
    value: 'gemini-4-neon',
    name: 'Gemini Neon',
    efforts: [
      effort('low', 'Low'),
      effort('medium', 'Medium'),
      effort('high', 'High'),
      effort('xhigh', 'Extra')
    ],
    defaultEffort: 'high'
  },
  {
    value: 'gemini-4-helium',
    name: 'Gemini Helium',
    efforts: [
      effort('low', 'Low'),
      effort('medium', 'Medium'),
      effort('high', 'High'),
      effort('xhigh', 'Extra')
    ],
    defaultEffort: 'high'
  },
  {
    value: 'gemini-4-carbon',
    name: 'Gemini Carbon',
    efforts: [effort('low', 'Low'), effort('medium', 'Medium'), effort('high', 'High')],
    defaultEffort: 'high'
  },
  {
    value: 'orchestrator-neon',
    name: 'Orchestrator (Neon)',
    efforts: [],
    defaultEffort: null
  }
]

const defaultModes = [
  { id: 'default', name: 'Default' },
  { id: 'accept-edits', name: 'Accept edits' },
  { id: 'auto', name: 'Auto' },
  { id: 'plan', name: 'Plan' }
]

type Params = Record<string, any>

export class FakeAntigravity {
  sessionPid?: number
  args: string[][] = []
  requests: { method: string; params: Params }[] = []
  notifications: { method: string; params: Params }[] = []
  answers: { id: number; result?: object; error?: object }[] = []
  models: FakeModel[] = antigravityModels
  availableModes = defaultModes
  defaultModel = 'gemini-4-neon'
  defaultMode = 'auto'
  authRequired = false
  usageReply: { stdout?: string; stderr?: string; exit: number } = {
    stdout: JSON.stringify({ command: { name: 'usage', data: { groups: [] } } }),
    exit: 0
  }
  replies: Record<string, (params: Params, state: { model: string; effort: string | null; mode: string }) => any> = {}
  private sockets = new Set<Socket>()
  private socket?: Socket
  private pendingPrompt?: { id: number | string; resolve: (result: object) => void; reject: (error: { code: number; message: string }) => void }
  private requestCount = 100
  private sessionCount = 0

  connect(socket: Socket) {
    let processId: number
    let state = {
      model: this.defaultModel,
      effort: this.models.find((m) => m.value === this.defaultModel)?.defaultEffort ?? null,
      mode: this.defaultMode
    }
    this.sockets.add(socket)
    socket.on('error', () => {})
    socket.on('close', () => this.sockets.delete(socket))
    createInterface({ input: socket }).on('error', () => {}).on('line', async (line) => {
      const { pid, args, id, method, params, result, error } = JSON.parse(line)
      if (pid) {
        processId = pid
        this.args.push(args)
        if (args[0] === 'usage') {
          socket.write(JSON.stringify(this.usageReply) + '\n')
        }
        return
      }
      if (!method) return this.answers.push({ id, result, error })
      if (id === undefined) {
        this.notifications.push({ method, params })
        if (method === 'session/cancel' && this.pendingPrompt) {
          this.pendingPrompt.resolve({ stopReason: 'cancelled' })
          this.pendingPrompt = undefined
        }
        return
      }
      this.requests.push({ method, params })
      const write = (reply: object) =>
        socket.write(JSON.stringify({ jsonrpc: '2.0', id, ...reply }) + '\n')
      try {
        if (this.replies[method]) {
          write({ result: await this.replies[method](params, state) })
          return
        }
        if (method === 'initialize') {
          write({ result: { protocolVersion: 1, agentCapabilities: {}, agentInfo: { name: 'Antigravity ACP Server', version: '1.6.7' } } })
        } else if (method === 'session/new') {
          if (this.authRequired) {
            write({ error: { code: -32000, message: 'Authentication required' } })
            return
          }
          const sessionId = `agy-session-${++this.sessionCount}`
          state = {
            model: this.defaultModel,
            effort: this.models.find((m) => m.value === this.defaultModel)?.defaultEffort ?? null,
            mode: this.defaultMode
          }
          write({
            result: {
              sessionId,
              configOptions: this.configOptionsOf(state),
              modes: { currentModeId: state.mode, availableModes: this.availableModes }
            }
          })
        } else if (method === 'session/resume') {
          if (this.authRequired) {
            write({ error: { code: -32000, message: 'Authentication required' } })
            return
          }
          write({
            result: {
              sessionId: params.sessionId,
              configOptions: this.configOptionsOf(state),
              modes: { currentModeId: state.mode, availableModes: this.availableModes }
            }
          })
        } else if (method === 'session/set_config_option') {
          if (params.configId === 'model') {
            state.model = params.value
            const found = this.models.find((m) => m.value === params.value)
            state.effort = found?.defaultEffort ?? null
          } else if (params.configId === 'thought_level') {
            state.effort = params.value
          } else if (params.configId === 'mode') {
            state.mode = params.value
          }
          write({ result: { configOptions: this.configOptionsOf(state) } })
        } else if (method === 'session/set_mode') {
          state.mode = params.modeId
          write({ result: {} })
        } else if (method === 'session/prompt') {
          this.socket = socket
          this.sessionPid = processId
          const reply = await new Promise<object>((resolve, reject) => {
            this.pendingPrompt = { id, resolve, reject }
          })
          write({ result: reply })
        } else if (method === 'session/close') {
          write({ result: {} })
        } else {
          write({ error: { code: -32601, message: `Method not found: ${method}` } })
        }
      } catch (failure: any) {
        write({ error: { code: failure?.code ?? -32600, message: failure?.message ?? String(failure) } })
      }
    })
  }

  private configOptionsOf(state: { model: string; effort: string | null; mode: string }) {
    const active = this.models.find((m) => m.value === state.model)
    const options: object[] = [
      {
        id: 'model',
        name: 'Model',
        category: 'model',
        type: 'select',
        currentValue: state.model,
        options: this.models.map(({ value, name }) => ({ value, name }))
      },
      {
        id: 'mode',
        name: 'Mode',
        category: 'mode',
        type: 'select',
        currentValue: state.mode,
        options: this.availableModes.map(({ id, name }) => ({ value: id, name }))
      }
    ]
    if (active?.efforts.length) {
      options.push({
        id: 'thought_level',
        name: 'Thinking level',
        category: 'thought_level',
        type: 'select',
        currentValue: state.effort ?? active.defaultEffort ?? active.efforts[0].value,
        options: active.efforts
      })
    }
    return options
  }

  sent(method: string) {
    return this.requests.filter((request) => request.method === method).map(({ params }) => params)
  }

  get prompts() {
    return this.sent('session/prompt').map(({ prompt }) => prompt.at(-1)?.text ?? '')
  }

  write(message: object) {
    this.socket!.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
  }

  update(update: object, sessionId?: string) {
    const activeSession = sessionId ?? this.sent('session/prompt').at(-1)?.sessionId
    this.write({ method: 'session/update', params: { sessionId: activeSession, update } })
  }

  chunk(text: string, messageId?: string) {
    this.update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text }, messageId })
  }

  requestPermission(toolCall: object, options = [
    { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
    { optionId: 'reject_once', name: 'Deny', kind: 'reject_once' }
  ]) {
    const id = this.requestCount++
    const sessionId = this.sent('session/prompt').at(-1)?.sessionId
    this.write({ id, method: 'session/request_permission', params: { sessionId, toolCall, options } })
    return id
  }

  end(stopReason = 'end_turn') {
    const pending = this.pendingPrompt
    this.pendingPrompt = undefined
    pending?.resolve({ stopReason })
  }

  failTurn(message: string, code = -32600) {
    const pending = this.pendingPrompt
    this.pendingPrompt = undefined
    pending?.reject({ code, message })
  }

  answer(text: string) {
    this.chunk(text)
    this.end()
  }

  exit(code: number, stderr = '') {
    this.socket!.write(JSON.stringify({ exit: code, stderr }) + '\n')
  }

  close() {
    for (const socket of this.sockets) socket.destroy()
  }
}
