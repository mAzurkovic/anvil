import type { Socket } from 'node:net'
import { createInterface } from 'node:readline'

interface FakeModel {
  value: string
  name: string
  efforts: { value: string; name: string }[]
  defaultEffort: string | null
}

const efforts = (...list: [string, string][]) => list.map(([value, name]) => ({ value, name }))

export const antigravityModels: FakeModel[] = [
  {
    value: 'gemini-4-neon',
    name: 'Gemini Neon',
    efforts: efforts(['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra']),
    defaultEffort: 'high'
  },
  {
    value: 'gemini-4-helium',
    name: 'Gemini Helium',
    efforts: efforts(['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra']),
    defaultEffort: 'high'
  },
  {
    value: 'gemini-4-carbon',
    name: 'Gemini Carbon',
    efforts: efforts(['low', 'Low'], ['medium', 'Medium'], ['high', 'High']),
    defaultEffort: 'high'
  },
  { value: 'orchestrator-neon', name: 'Orchestrator (Neon)', efforts: [], defaultEffort: null }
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
  models = antigravityModels
  availableModes = defaultModes
  commands: { name: string; description: string; input?: { hint: string } }[] = [
    { name: 'compact', description: 'Free up context', input: { hint: '<instructions>' } },
    { name: 'factory', description: 'Run software factory' },
    { name: 'my-ship', description: 'Check, then ship' },
    { name: 'ship', description: 'Ship the workspace' }
  ]
  defaultModel = 'gemini-4-neon'
  defaultMode = 'auto'
  authRequired = false
  usageReply: { stdout?: string; stderr?: string; exit: number } = {
    stdout: JSON.stringify({ command: { name: 'usage', data: { groups: [] } } }),
    exit: 0
  }
  replies: Record<string, (params: Params) => any> = {}
  private sockets = new Set<Socket>()
  private socket?: Socket
  private pendingPrompt?: { resolve: (result: object) => void; reject: (error: { code: number; message: string }) => void }
  private requestCount = 100
  private sessionCount = 0

  connect(socket: Socket) {
    let processId: number
    let state = { model: this.defaultModel, effort: this.defaultEffort(this.defaultModel), mode: this.defaultMode }
    this.sockets.add(socket)
    socket.on('error', () => {})
    socket.on('close', () => this.sockets.delete(socket))
    createInterface({ input: socket }).on('error', () => {}).on('line', async (line) => {
      const { pid, args, id, method, params, result, error } = JSON.parse(line)
      if (pid) {
        processId = pid
        this.args.push(args)
        if (args[0] === 'usage') socket.write(JSON.stringify(this.usageReply) + '\n')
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
      const write = (reply: object) => socket.write(JSON.stringify({ jsonrpc: '2.0', id, ...reply }) + '\n')
      try {
        if (this.replies[method]) return write({ result: await this.replies[method](params) })
        if (method === 'initialize') return write({ result: { protocolVersion: 1, agentCapabilities: {} } })
        if (method === 'session/new' || method === 'session/resume') {
          if (this.authRequired) return write({ error: { code: -32000, message: 'Authentication required' } })
          const sessionId = method === 'session/resume' ? params.sessionId : `agy-session-${++this.sessionCount}`
          if (method === 'session/new') {
            state = { model: this.defaultModel, effort: this.defaultEffort(this.defaultModel), mode: this.defaultMode }
          }
          write({
            result: {
              sessionId,
              configOptions: this.configOptionsOf(state),
              modes: { currentModeId: state.mode, availableModes: this.availableModes }
            }
          })
          setImmediate(() => {
            if (!socket.destroyed) {
              socket.write(
                JSON.stringify({
                  jsonrpc: '2.0',
                  method: 'session/update',
                  params: {
                    sessionId,
                    update: { sessionUpdate: 'available_commands_update', availableCommands: this.commands }
                  }
                }) + '\n'
              )
            }
          })
          return
        }
        if (method === 'session/set_config_option') {
          if (params.configId === 'model') {
            state.model = params.value
            state.effort = this.defaultEffort(params.value)
          } else if (params.configId === 'thought_level') state.effort = params.value
          else if (params.configId === 'mode') state.mode = params.value
          return write({ result: { configOptions: this.configOptionsOf(state) } })
        }
        if (method === 'session/set_mode') {
          state.mode = params.modeId
          return write({ result: {} })
        }
        if (method === 'session/prompt') {
          this.socket = socket
          this.sessionPid = processId
          return write({ result: await new Promise<object>((resolve, reject) => { this.pendingPrompt = { resolve, reject } }) })
        }
        write(method === 'session/close' ? { result: {} } : { error: { code: -32601, message: `Method not found: ${method}` } })
      } catch (failure: any) {
        write({ error: { code: failure?.code ?? -32600, message: failure?.message ?? String(failure) } })
      }
    })
  }

  private defaultEffort(model: string) {
    return this.models.find((item) => item.value === model)?.defaultEffort ?? null
  }

  private configOptionsOf(state: { model: string; effort: string | null; mode: string }) {
    const active = this.models.find((item) => item.value === state.model)
    return [
      { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: state.model, options: this.models.map(({ value, name }) => ({ value, name })) },
      { id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: state.mode, options: this.availableModes.map(({ id, name }) => ({ value: id, name })) },
      ...(active?.efforts.length ? [{ id: 'thought_level', name: 'Thinking level', category: 'thought_level', type: 'select', currentValue: state.effort ?? active.defaultEffort ?? active.efforts[0].value, options: active.efforts }] : [])
    ]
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
    this.write({ method: 'session/update', params: { sessionId: sessionId ?? this.sent('session/prompt').at(-1)?.sessionId, update } })
  }

  chunk(text: string) {
    this.update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })
  }

  requestPermission(
    toolCall: object,
    options = [
      { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
      { optionId: 'reject_once', name: 'Deny', kind: 'reject_once' }
    ]
  ) {
    const id = this.requestCount++
    this.write({ id, method: 'session/request_permission', params: { sessionId: this.sent('session/prompt').at(-1)?.sessionId, toolCall, options } })
    return id
  }

  requestElicitation(params: Params) {
    const id = this.requestCount++
    this.write({
      id,
      method: 'elicitation/create',
      params: { sessionId: this.sent('session/prompt').at(-1)?.sessionId, mode: 'form', ...params }
    })
    return id
  }

  cancelRequest(requestId: number) {
    this.write({ method: 'notifications/cancelled', params: { requestId } })
  }

  end(stopReason = 'end_turn') {
    const pending = this.pendingPrompt
    this.pendingPrompt = undefined
    pending?.resolve({ stopReason })
  }

  answer(text: string) {
    this.chunk(text)
    this.end()
  }

  close() {
    for (const socket of this.sockets) socket.destroy()
  }
}
