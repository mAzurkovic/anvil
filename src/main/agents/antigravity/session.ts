import { randomUUID, type UUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { pictureType } from '../../../shared/files'
import { terminal } from '../../environment'
import type { AgentEvent, AgentProcess, StartOptions } from '../agent'
import { createUpdates } from '../updates'
import { allowResponse, createPermission, type PermissionDecision } from './approvals'
import {
  AUTH_REQUIRED,
  connect,
  Refusal,
  SESSION_NOT_FOUND,
  type Connection
} from './connection'
import { extractSnapshot } from './info'
import { mergeToolCall, toToolItem } from './items'
import type {
  ConfigOption,
  Message,
  PermissionOption,
  SessionReply,
  SessionUpdate,
  ToolCall
} from './protocol'

type SessionOptions = Pick<Options, 'model' | 'effort' | 'mode'>

function isTurboMode(id: string) {
  return id === 'turbo' || id === 'always-proceed'
}

export function start(
  { folder, resumeId, options }: StartOptions,
  onEvent: (event: AgentEvent) => void
): AgentProcess {
  const unanswered = new Set<string>()
  const waiting = new Set<string>()
  const tools = new Map<string, ToolCall>()
  const running = new Map<string, ToolItem>()
  const refused = new Set<string>()
  const approvals = new Map<
    string,
    { requestId: number | string; decision: PermissionDecision }
  >()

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

  function settle(itemId: string, answer: 'allow' | 'deny' | 'closed') {
    const approval = approvals.get(itemId)
    if (!approval) return
    const { requestId, decision } = approval
    approvals.delete(itemId)
    if (answer === 'deny') {
      refused.add(decision.item.actionId)
      const action = running.get(decision.item.actionId)
      running.delete(decision.item.actionId)
      show({ ...(action ?? decision.deniedLine), state: 'denied' })
    }
    show({ ...decision.item, answer })
    antigravity.respond(
      requestId,
      answer === 'closed' ? decision.cancelled : decision[answer]
    )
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
    const signedOut = error instanceof Refusal && error.code === AUTH_REQUIRED
    const advice = signedOut ? 'Sign in to Antigravity: run `agy` in the terminal.' : null
    showNotice([error.message, advice].filter(Boolean).join('\n'))
  }

  function reportTurnEnd() {
    if (closed) return
    onEvent({ type: 'turnEnd', more: activePrompts > 0 || unanswered.size > 0 })
  }

  function applySnapshot(reply: SessionReply) {
    const snap = extractSnapshot(reply)
    if (snap.model) model = snap.model
    effort = snap.effort
    if (snap.modes.length) availableModes = snap.modes
    availableEfforts = snap.efforts.map(({ value }) => value)
    if (snap.mode && !localTurbo) {
      mode = isTurboMode(snap.mode) ? 'turbo' : snap.mode
    }
  }

  function handlePermission(requestId: number | string, params: Record<string, any>) {
    const toolCall = (params.toolCall ?? {}) as ToolCall
    const permOptions = (params.options ?? []) as PermissionOption[]
    if (localTurbo) {
      antigravity.respond(requestId, allowResponse(permOptions))
      return
    }
    flushText()
    const merged = toolCall.toolCallId
      ? mergeToolCall(tools.get(toolCall.toolCallId), toolCall)
      : toolCall
    const decision = createPermission(merged, permOptions, folder)
    approvals.set(decision.item.id, { requestId, decision })
    show(decision.item)
  }

  function handleUpdate(update: SessionUpdate) {
    if (update.sessionUpdate === 'agent_message_chunk') {
      const { content, messageId } = update as Extract<
        SessionUpdate,
        { sessionUpdate: 'agent_message_chunk' }
      >
      if (content?.type !== 'text' || !content.text) return
      if (openText && messageId && openText.messageId && openText.messageId !== messageId) {
        flushText()
      }
      openText ??= { id: randomUUID(), messageId, text: '' }
      openText.text += content.text
      showSoon({ id: openText.id, kind: 'text', text: openText.text })
      showActivity('Writing')
    } else if (update.sessionUpdate === 'agent_thought_chunk') {
      showActivity('Thinking')
    } else if (
      update.sessionUpdate === 'tool_call' ||
      update.sessionUpdate === 'tool_call_update'
    ) {
      flushText()
      showActivity(null)
      const call = update as ToolCall
      if (!call.toolCallId) return
      const merged = mergeToolCall(tools.get(call.toolCallId), call)
      tools.set(call.toolCallId, merged)
      const denied = merged.status === 'failed' && refused.has(call.toolCallId)
      const item = toToolItem(merged, folder, denied)
      if (item.state === 'running') running.set(item.id, item)
      else running.delete(item.id)
      show(item)
    } else if (update.sessionUpdate === 'current_mode_update') {
      const { currentModeId } = update as Extract<
        SessionUpdate,
        { sessionUpdate: 'current_mode_update' }
      >
      if (!localTurbo && currentModeId) {
        mode = isTurboMode(currentModeId) ? 'turbo' : currentModeId
        if (opened) onEvent({ type: 'mode', mode })
      }
    } else if (update.sessionUpdate === 'config_option_update') {
      const { configOptions } = update as Extract<
        SessionUpdate,
        { sessionUpdate: 'config_option_update' }
      >
      const beforeMode = mode
      applySnapshot({ configOptions })
      if (opened && mode !== beforeMode) onEvent({ type: 'mode', mode })
    } else if (update.sessionUpdate === 'compaction_update') {
      const { status, inProgress } = update as Extract<
        SessionUpdate,
        { sessionUpdate: 'compaction_update' }
      >
      const compacting = inProgress || status === 'in_progress' || status === 'compacting'
      showActivity(compacting ? 'Making the conversation shorter' : null)
    } else if (update.sessionUpdate === 'prompt_suggestions_update') {
      const { suggestions } = update as Extract<
        SessionUpdate,
        { sessionUpdate: 'prompt_suggestions_update' }
      >
      const first = suggestions?.[0]
      const text = typeof first === 'string' ? first : first?.text
      if (text) onEvent({ type: 'suggestion', text })
    } else if (update.sessionUpdate === 'notice') {
      const { message, text } = update as Extract<SessionUpdate, { sessionUpdate: 'notice' }>
      if (message || text) showNotice((message ?? text)!)
    }
  }

  function receive(message: Message) {
    if (closed) return
    if (message.id !== undefined) {
      if (message.method === 'session/request_permission') {
        return handlePermission(message.id, message.params ?? {})
      }
      return antigravity.refuse(message.id, `Anvil does not support ${message.method}.`)
    }
    if (message.method === 'session/update') {
      const params = message.params
      if (params?.sessionId && sessionId && params.sessionId !== sessionId) return
      if (params?.update) handleUpdate(params.update as SessionUpdate)
    }
  }

  async function setMode(wanted: string) {
    const nativeTurbo = availableModes.find(isTurboMode)
    if (wanted === 'turbo' && !nativeTurbo) {
      const fallback = availableModes.includes('auto')
        ? 'auto'
        : availableModes.includes('accept-edits')
          ? 'accept-edits'
          : 'default'
      if (!availableModes.length || availableModes.includes(fallback)) {
        await antigravity.request('session/set_mode', { sessionId, modeId: fallback }).catch(() => {})
      }
      localTurbo = true
      mode = 'turbo'
      return
    }
    const modeId = wanted === 'turbo' ? nativeTurbo! : wanted
    await antigravity.request('session/set_mode', { sessionId, modeId })
    localTurbo = false
    mode = isTurboMode(modeId) ? 'turbo' : modeId
  }

  async function applyOptions(patch: Partial<SessionOptions>) {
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
    if (patch.mode) {
      await setMode(patch.mode)
    }
  }

  async function openSession(): Promise<SessionReply | undefined> {
    if (!resumeId) {
      return antigravity.request<SessionReply>('session/new', { cwd: folder, mcpServers: [] })
    }
    try {
      const resumed = await antigravity.request<SessionReply>('session/resume', {
        sessionId: resumeId,
        cwd: folder,
        mcpServers: []
      })
      return { ...resumed, sessionId: resumed.sessionId ?? resumeId }
    } catch (error) {
      if (
        error instanceof Refusal &&
        (error.code === SESSION_NOT_FOUND || /session not found/i.test(error.message))
      ) {
        showNotice(error.message)
        close([...unanswered])
        return undefined
      }
      throw error
    }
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
    const session = await openSession()
    if (!session || closed) return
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

  async function change(patch: Partial<Options>): Promise<Partial<Options>> {
    if (!opened || closed) return {}
    await applyOptions(patch)
    return patch.mode ? { mode } : {}
  }

  return {
    async send(uuid: UUID, text: string, pictures: Uint8Array[]) {
      unanswered.add(uuid)
      waiting.add(uuid)
      const prompt = [
        ...pictures.map((data) => ({
          type: 'image',
          data: Buffer.from(data).toString('base64'),
          mimeType: pictureType(data)
        })),
        ...(text.trim() ? [{ type: 'text', text }] : [])
      ]
      await lastChange
      if (waiting.delete(uuid) && opened && !closed) startTurn(uuid, prompt)
    },
    answer(itemId: string, allow: boolean) {
      settle(itemId, allow ? 'allow' : 'deny')
    },
    change(patch: Partial<Options>) {
      const result = lastChange.then(() => change(patch))
      lastChange = result.catch(() => {})
      return result
    },
    stop() {
      if (!opened) return close()
      for (const uuid of waiting) unanswered.delete(uuid)
      waiting.clear()
      if (!activePrompts && !unanswered.size) return reportTurnEnd()
      antigravity.notify('session/cancel', { sessionId })
    },
    close: () => close()
  }
}
