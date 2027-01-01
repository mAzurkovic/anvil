import { randomUUID, type UUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { pictureType } from '../../../shared/files'
import { terminal } from '../../environment'
import type { AgentEvent, AgentProcess, StartOptions } from '../agent'
import { createUpdates } from '../updates'
import { rememberCommands } from './completions'
import { AUTH_REQUIRED, connect, Refusal, SESSION_NOT_FOUND, type Connection } from './connection'
import { extractSnapshot } from './info'
import { allowOutcome, createPermission, mergeToolCall, toToolItem, type PermissionDecision } from './items'
import type {
  ConfigOption, ElicitationParams, Message, PermissionOption, SessionReply, SessionUpdate, ToolCall
} from './protocol'
import { createQuestionRequest, type QuestionDecision } from './questions'

type PendingRequest =
  | { kind: 'permission'; requestId: number | string; decision: PermissionDecision }
  | { kind: 'question'; requestId: number | string; decision: QuestionDecision }

const isTurbo = (id: string) => id === 'turbo' || id === 'always-proceed'

export function start(
  { folder, resumeId, options }: StartOptions,
  onEvent: (event: AgentEvent) => void
): AgentProcess {
  const unanswered = new Set<string>()
  const waiting = new Set<string>()
  const tools = new Map<string, ToolCall>()
  const running = new Map<string, ToolItem>()
  const refused = new Set<string>()
  const approvals = new Map<string, PendingRequest>()

  let antigravity: Connection
  let sessionId: string
  let model = ''
  let effort: string | null = null
  let mode = 'default'
  let localTurbo = false
  let availableModes: string[] = []
  let availableEfforts: string[] = []
  let openText: { id: string; messageId?: string | null; text: string } | null = null
  let activePrompts = 0
  let opened = false
  let closed = false

  const { show, showSoon, showNow, showActivity, showNotice } = createUpdates(onEvent)

  function flushText() {
    showNow()
    openText = null
  }

  function settle(
    itemId: string,
    answer: 'allow' | 'deny' | 'closed',
    given?: QuestionAnswer[],
    respond = true
  ) {
    const approval = approvals.get(itemId)
    if (!approval) return
    approvals.delete(itemId)
    if (approval.kind === 'question') {
      const response =
        answer === 'closed'
          ? approval.decision.cancelled
          : approval.decision.buildResponse(given ?? [])
      show({
        ...approval.decision.item,
        answer: answer === 'closed' ? 'closed' : response.action === 'accept' ? 'allow' : 'deny'
      })
      if (respond) antigravity.respond(approval.requestId, response)
      return
    }
    const { requestId, decision } = approval
    if (answer === 'deny') {
      refused.add(decision.item.actionId)
      const action = running.get(decision.item.actionId)
      running.delete(decision.item.actionId)
      show({ ...(action ?? decision.deniedLine), state: 'denied' })
    }
    show({ ...decision.item, answer })
    if (respond) antigravity.respond(requestId, answer === 'closed' ? decision.cancelled : decision[answer])
  }

  function closeOpenActions() {
    flushText()
    for (const action of running.values()) show({ ...action, state: 'failed' })
    running.clear()
    for (const itemId of [...approvals.keys()]) settle(itemId, 'closed')
  }

  function close(takenBack?: string[]) {
    if (closed) return
    closed = true
    closeOpenActions()
    if (opened && sessionId) antigravity.request('session/close', { sessionId }).catch(() => {})
    antigravity?.close()
    onEvent({ type: 'closed', takenBack })
  }

  function fail(error: Error) {
    if (closed) return
    if (unanswered.size || activePrompts > 0) showNotice(error.message)
    close()
  }

  function showFailure(error: Error) {
    const advice = error instanceof Refusal && error.code === AUTH_REQUIRED
      ? 'Sign in to Antigravity: run `agy` in the terminal.'
      : null
    showNotice([error.message, advice].filter(Boolean).join('\n'))
  }

  function reportTurnEnd() {
    if (!closed) onEvent({ type: 'turnEnd', more: activePrompts > 0 || unanswered.size > 0 })
  }

  function applySnapshot(reply: SessionReply) {
    const snap = extractSnapshot(reply)
    if (snap.model) model = snap.model
    effort = snap.effort
    if (snap.modes.length) availableModes = snap.modes
    availableEfforts = snap.efforts
    if (snap.mode && !localTurbo) mode = isTurbo(snap.mode) ? 'turbo' : snap.mode
  }

  function handlePermission(requestId: number | string, toolCall: ToolCall = { toolCallId: '' }, permOptions: PermissionOption[] = []) {
    if (localTurbo) return antigravity.respond(requestId, allowOutcome(permOptions))
    flushText()
    const merged = toolCall.toolCallId ? mergeToolCall(tools.get(toolCall.toolCallId), toolCall) : toolCall
    const decision = createPermission(merged, permOptions, folder)
    approvals.set(decision.item.id, { kind: 'permission', requestId, decision })
    show(decision.item)
  }

  function handleElicitation(requestId: number | string, params?: ElicitationParams) {
    const decision = createQuestionRequest(params)
    if (!decision) return antigravity.refuse(requestId, 'Anvil does not support this elicitation.')
    flushText()
    approvals.set(decision.item.id, { kind: 'question', requestId, decision })
    show(decision.item)
  }

  function handleUpdate(update: SessionUpdate) {
    if (update.sessionUpdate === 'agent_message_chunk') {
      if (update.content.type !== 'text' || !update.content.text) return
      if (openText && update.messageId && openText.messageId && openText.messageId !== update.messageId) flushText()
      openText ??= { id: randomUUID(), messageId: update.messageId, text: '' }
      openText.text += update.content.text
      showSoon({ id: openText.id, kind: 'text', text: openText.text })
      showActivity('Writing')
    } else if (update.sessionUpdate === 'agent_thought_chunk') {
      showActivity('Thinking')
    } else if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
      flushText()
      showActivity(null)
      if (!update.toolCallId) return
      const merged = mergeToolCall(tools.get(update.toolCallId), update)
      tools.set(update.toolCallId, merged)
      const item = toToolItem(merged, folder, merged.status === 'failed' && refused.has(update.toolCallId))
      if (item.state === 'running') running.set(item.id, item)
      else running.delete(item.id)
      show(item)
    } else if (update.sessionUpdate === 'current_mode_update' && !localTurbo && update.currentModeId) {
      mode = isTurbo(update.currentModeId) ? 'turbo' : update.currentModeId
      if (opened) onEvent({ type: 'mode', mode })
    } else if (update.sessionUpdate === 'config_option_update') {
      const before = mode
      applySnapshot({ configOptions: update.configOptions })
      if (opened && mode !== before) onEvent({ type: 'mode', mode })
    } else if (update.sessionUpdate === 'available_commands_update') {
      rememberCommands(folder, update.availableCommands ?? [])
    } else if (update.sessionUpdate === 'compaction_update') {
      const active = update.inProgress || update.status === 'in_progress' || update.status === 'compacting'
      showActivity(active ? 'Making the conversation shorter' : null)
    } else if (update.sessionUpdate === 'prompt_suggestions_update') {
      const first = update.suggestions?.[0]
      const text = typeof first === 'string' ? first : first?.text
      if (text) onEvent({ type: 'suggestion', text })
    } else if (update.sessionUpdate === 'notice' && (update.message || update.text)) {
      showNotice((update.message ?? update.text)!)
    }
  }

  function receive(message: Message) {
    if (closed) return
    if (message.id !== undefined) {
      if (message.method === 'session/request_permission') {
        const params = message.params as { toolCall?: ToolCall; options?: PermissionOption[] } | undefined
        return handlePermission(message.id, params?.toolCall, params?.options)
      }
      if (message.method === 'elicitation/create') {
        return handleElicitation(message.id, message.params as ElicitationParams | undefined)
      }
      return antigravity.refuse(message.id, `Anvil does not support ${message.method}.`)
    }
    if (message.method === '$/cancelRequest' || message.method === 'notifications/cancelled') {
      const requestId = message.params?.requestId ?? message.params?.id
      const pending = [...approvals.entries()].find(([, value]) => value.requestId === requestId)
      if (pending) settle(pending[0], 'closed', undefined, false)
      return
    }
    if (message.method === 'session/update') {
      const params = message.params as { sessionId?: string; update?: SessionUpdate } | undefined
      if ((!params?.sessionId || !sessionId || params.sessionId === sessionId) && params?.update) {
        handleUpdate(params.update)
      }
    }
  }

  function allowPendingPermissions() {
    for (const [itemId, pending] of [...approvals]) {
      if (pending.kind === 'permission') settle(itemId, 'allow')
    }
  }

  async function setMode(wanted: string) {
    const nativeTurbo = availableModes.find(isTurbo)
    if (wanted === 'turbo' && !nativeTurbo) {
      localTurbo = true
      mode = 'turbo'
      allowPendingPermissions()
      const fallback = ['auto', 'accept-edits', 'default'].find((id) => availableModes.includes(id)) ?? 'default'
      if (!availableModes.length || availableModes.includes(fallback)) {
        await antigravity.request('session/set_mode', { sessionId, modeId: fallback }).catch(() => {})
      }
      return
    }
    const modeId = wanted === 'turbo' ? nativeTurbo! : wanted
    await antigravity.request('session/set_mode', { sessionId, modeId })
    localTurbo = false
    mode = isTurbo(modeId) ? 'turbo' : modeId
    if (isTurbo(modeId)) allowPendingPermissions()
  }

  async function applyOptions(patch: Partial<Pick<Options, 'model' | 'effort' | 'mode'>>) {
    if (patch.model) {
      const reply = await antigravity.request<{ configOptions?: ConfigOption[] }>(
        'session/set_config_option',
        { sessionId, configId: 'model', value: patch.model }
      )
      model = patch.model
      if (reply?.configOptions) applySnapshot({ configOptions: reply.configOptions })
    }
    if (patch.effort && (!availableEfforts.length || availableEfforts.includes(patch.effort))) {
      const reply = await antigravity.request<{ configOptions?: ConfigOption[] }>(
        'session/set_config_option',
        { sessionId, configId: 'thought_level', value: patch.effort }
      )
      effort = patch.effort
      if (reply?.configOptions) applySnapshot({ configOptions: reply.configOptions })
    }
    if (patch.mode) await setMode(patch.mode)
  }

  async function open() {
    const found = await terminal
    if (closed) return
    if (found?.failure) {
      showNotice(found.failure)
      found.failure = undefined
    }
    if (!existsSync(folder)) throw new Error(`The folder ${folder} does not exist.`)
    antigravity = connect(found, receive, fail)
    await antigravity.ready
    let session: SessionReply
    try {
      session = resumeId
        ? await antigravity.request<SessionReply>('session/resume', { sessionId: resumeId, cwd: folder, mcpServers: [] })
        : await antigravity.request<SessionReply>('session/new', { cwd: folder, mcpServers: [] })
    } catch (error) {
      if (resumeId && error instanceof Refusal && (error.code === SESSION_NOT_FOUND || /session not found/i.test(error.message))) {
        showNotice(error.message)
        return close([...unanswered])
      }
      throw error
    }
    if (closed) return
    sessionId = session.sessionId ?? resumeId!
    applySnapshot(session)
    try {
      await applyOptions({ model: options.model, effort: options.effort, mode: options.mode })
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      showFailure(error)
      onEvent({ type: 'refused', model, effort, mode })
      return close()
    }
    opened = true
  }

  const opening = open().catch((error) => {
    if (error instanceof Refusal && !closed) {
      showFailure(error)
      close()
    } else {
      fail(error)
    }
  })
  let lastChange: Promise<unknown> = opening

  async function startTurn(uuid: string, prompt: object[]) {
    activePrompts++
    onEvent({ type: 'started', resumeId: sessionId, model, mode })
    showActivity(null)
    try {
      await antigravity.request('session/prompt', { sessionId, prompt })
    } catch (error) {
      if (!closed) showFailure(error as Error)
    } finally {
      activePrompts--
      unanswered.delete(uuid)
      if (!closed) {
        if (activePrompts === 0) {
          closeOpenActions()
          showActivity(null)
        }
        reportTurnEnd()
      }
    }
  }

  return {
    async send(uuid: UUID, text: string, pictures: Uint8Array[]) {
      unanswered.add(uuid)
      waiting.add(uuid)
      const prompt = [
        ...pictures.map((data) => ({ type: 'image', data: Buffer.from(data).toString('base64'), mimeType: pictureType(data) })),
        ...(text.trim() ? [{ type: 'text', text }] : [])
      ]
      await lastChange
      if (waiting.delete(uuid) && opened && !closed) startTurn(uuid, prompt)
    },
    answer: (itemId: string, allow: boolean, answers?: QuestionAnswer[]) =>
      settle(itemId, allow ? 'allow' : 'deny', answers),
    change(patch: Partial<Options>) {
      const result = lastChange.then(async () => {
        if (!opened || closed) return {}
        await applyOptions(patch)
        return patch.mode ? { mode } : {}
      })
      lastChange = result.catch(() => {})
      return result
    },
    stop() {
      if (!opened) return close()
      for (const uuid of waiting) unanswered.delete(uuid)
      waiting.clear()
      closeOpenActions()
      if (!activePrompts && !unanswered.size) return reportTurnEnd()
      antigravity.notify('session/cancel', { sessionId })
    },
    close: () => close()
  }
}
