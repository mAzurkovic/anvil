import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { pictureType } from '../../../shared/files'
import { terminal } from '../../environment'
import type { AgentEvent, AgentProcess, StartOptions } from '../agent'
import { createUpdates } from '../updates'
import { createApprovalItem, toRequest, type Request } from './approvals'
import { connect, Refusal, type Connection } from './connection'
import { listModels, readConfig, supportedEffort } from './info'
import { messageText, suggestedQuestionItem, toLines } from './items'
import { modeOf, modes } from './modes'
import type { AccountReply, Config, Failure, FileChange, Message, Model, OpenThread } from './protocol'

type SessionOptions = Pick<Options, 'model' | 'effort' | 'mode'>

const separateReviews: Record<string, string> = {
  networkAccess: 'Network',
  requestPermissions: 'Permissions',
  writeStdin: 'Input'
}

const activities: Record<string, string> = {
  contextCompaction: 'Making the conversation shorter',
  collabAgentToolCall: 'Waiting for a subagent'
}

export function start(
  { folder, resumeId, options }: StartOptions,
  onEvent: (event: AgentEvent) => void
): AgentProcess {
  const unanswered = new Map<string, string | null>()
  const waiting = new Set<string>()
  const endedTurns = new Set<string>()
  const texts = new Map<string, string>()
  const running = new Map<string, ToolItem>()
  const refused = new Set<string>()
  const fileChanges = new Map<string, FileChange[]>()
  const approvals = new Map<
    string,
    { item: ApprovalItem; threadId: string; requestId: Message['id']; request: Request }
  >()
  let selected: SessionOptions
  let codex: Connection
  let config: Config
  let models: Model[]
  let threadId: string
  let model: string
  let mode: string
  let activeTurn: string | undefined
  let endingTurns = 0
  let opened = false
  let closed = false

  const { show, showSoon, showNow, showActivity, showNotice } = createUpdates(onEvent)

  function showText(id: string, text: string) {
    if (text) show({ id, kind: 'text', text })
  }

  function refuseAction(id: string, lines: ToolItem[]) {
    refused.add(id)
    const action = running.get(id)
    running.delete(id)
    for (const line of action ? [action] : lines) show({ ...line, state: 'denied' })
  }

  function settle(itemId: string, answer: 'allow' | 'deny' | 'closed', given?: QuestionAnswer[]) {
    const approval = approvals.get(itemId)
    if (!approval) return
    const { item, requestId, request } = approval
    approvals.delete(itemId)
    if (answer === 'deny') refuseAction(item.actionId, request.deniedLines)
    show({ ...item, answer })
    if (answer !== 'closed') {
      codex.respond(requestId, given && request.respond ? request.respond(given) : request[answer])
    }
  }

  function closeOpenActions(ofThread?: string) {
    showNow()
    for (const action of running.values()) show({ ...action, state: 'failed' })
    running.clear()
    texts.clear()
    for (const [itemId, { threadId }] of approvals) {
      if (!ofThread || threadId === ofThread) settle(itemId, 'closed')
    }
  }

  function close(takenBack?: string[]) {
    if (closed) return
    closed = true
    closeOpenActions()
    codex?.close()
    onEvent({ type: 'closed', takenBack })
  }

  function fail(error: Error) {
    if (closed) return
    if (unanswered.size || activeTurn) showNotice(error.message)
    close()
  }

  async function isSignedOut() {
    try {
      const reply = await codex.request<AccountReply>('account/read', {})
      return !reply.account && reply.requiresOpenaiAuth
    } catch {
      return false
    }
  }

  async function showFailure({ message, additionalDetails, codexErrorInfo }: Failure) {
    const signedOut = codexErrorInfo === 'unauthorized' || (await isSignedOut())
    const advice = signedOut && 'Sign in to ChatGPT: run `codex login` in the terminal.'
    showNotice([message, additionalDetails, advice].filter(Boolean).join('\n'))
  }

  function reportTurnEnd() {
    if (closed) return
    onEvent({ type: 'turnEnd', more: activeTurn !== undefined || unanswered.size > 0 || endingTurns > 0 })
  }

  async function completeTurn({ id, error }: { id: string; error: Failure | null }) {
    endingTurns++
    closeOpenActions(threadId)
    endedTurns.add(id)
    if (activeTurn === id) activeTurn = undefined
    for (const [uuid, turnId] of unanswered) if (turnId === id) unanswered.delete(uuid)
    if (error) await showFailure(error)
    endingTurns--
    reportTurnEnd()
  }

  async function startTurn(uuid: string, input: object[]) {
    try {
      const { turn } = await codex.request<{ turn: { id: string } }>('turn/start', { threadId, input })
      if (!endedTurns.has(turn.id)) return unanswered.set(uuid, turn.id)
      unanswered.delete(uuid)
    } catch (error) {
      if (closed) return
      unanswered.delete(uuid)
      await showFailure(error as Error)
    }
    reportTurnEnd()
  }

  function answerRequest(message: Message) {
    const request = toRequest(message, folder, fileChanges, running)
    if (request) {
      const item = createApprovalItem(request)
      const { threadId } = message.params
      approvals.set(item.id, { item, threadId, requestId: message.id, request })
      show(item)
    } else if (message.method === 'mcpServer/elicitation/request') {
      const { message: text, url } = message.params
      showText(randomUUID(), [text, url].filter(Boolean).join('\n\n'))
      codex.respond(message.id, { action: 'decline', content: null, _meta: null })
    } else {
      codex.refuse(message.id, `Anvil does not support ${message.method}.`)
    }
  }

  function receive(message: Message) {
    if (closed) return
    if (message.id !== undefined) return answerRequest(message)
    if (message.method === 'serverRequest/resolved') {
      const { requestId } = message.params
      const approval = [...approvals.values()].find((approval) => approval.requestId === requestId)
      if (approval) settle(approval.item.id, 'closed')
      return
    }
    if (message.method === 'item/started' && message.params.item.type === 'fileChange') {
      return fileChanges.set(message.params.item.id, message.params.item.changes)
    }
    if (message.method === 'item/completed') fileChanges.delete(message.params.item.id)
    if (message.params?.threadId !== threadId) return
    if (message.method === 'thread/settings/updated') {
      const { threadSettings } = message.params
      model = threadSettings.model
      mode = modeOf(threadSettings, threadSettings.sandboxPolicy)
      if (opened) onEvent({ type: 'mode', mode })
    } else if (message.method === 'turn/started') {
      if (endedTurns.has(message.params.turn.id)) return
      activeTurn = message.params.turn.id
      onEvent({ type: 'started', resumeId: threadId, model, mode })
      showActivity(null)
    } else if (message.method === 'turn/completed') {
      completeTurn(message.params.turn)
    } else if (
      message.method === 'item/agentMessage/delta' ||
      message.method === 'item/plan/delta'
    ) {
      const { itemId, delta } = message.params
      const text = (texts.get(itemId) ?? '') + delta
      texts.set(itemId, text)
      showSoon({ id: itemId, kind: 'text', text })
      showActivity('Writing')
    } else if (message.method === 'error') {
      if (message.params.willRetry) showActivity('No answer from ChatGPT. Trying again')
    } else if (message.method === 'item/started') {
      showActivity(activities[message.params.item.type] ?? null)
      for (const line of toLines(message.params.item, false, folder)) {
        running.set(line.id, line)
        show(line)
      }
    } else if (message.method === 'item/completed') {
      const { item } = message.params
      running.delete(item.id)
      texts.delete(item.id)
      showActivity(null)
      showText(item.id, messageText(item))
      const suggested = suggestedQuestionItem(item)
      if (suggested) show(suggested)
      for (const line of toLines(item, true, folder)) {
        const denied = line.state === 'failed' && refused.has(item.id)
        show(denied ? { ...line, state: 'denied' } : line)
      }
    } else if (message.method === 'item/autoApprovalReview/completed') {
      const { reviewId, targetItemId, review, action } = message.params
      if (!['denied', 'timedOut'].includes(review.status)) return
      if (targetItemId && action.type !== 'writeStdin') refused.add(targetItemId)
      const name = separateReviews[action.type]
      if (!name) return
      show({
        id: reviewId,
        kind: 'tool',
        name,
        summary: action.target ?? action.stdin ?? JSON.stringify(action.permissions),
        state: 'denied',
        output: review.rationale ?? undefined
      })
    }
  }

  async function update(next: SessionOptions) {
    const before = mode
    const preset = next.mode ? modes[next.mode] : undefined
    const effort = supportedEffort(models, next.model, [next.effort, config.model_reasoning_effort])
    if (next.mode) mode = next.mode
    try {
      await codex.request('thread/settings/update', {
        threadId,
        model: next.model,
        effort,
        ...(preset && {
          approvalPolicy: preset.approvalPolicy,
          approvalsReviewer: preset.approvalsReviewer,
          sandboxPolicy: preset.sandboxPolicy,
          collaborationMode: {
            mode: preset.mode,
            settings: { model: next.model, reasoning_effort: effort, developer_instructions: null }
          }
        })
      })
    } catch (error) {
      mode = before
      if (opened) onEvent({ type: 'mode', mode })
      throw error
    }
  }

  async function openThread() {
    const settings = { config: { 'tools.experimental_request_user_input.enabled': true } }
    if (!resumeId) return codex.request<OpenThread>('thread/start', { cwd: folder, ...settings })
    try {
      return await codex.request<OpenThread>('thread/resume', {
        threadId: resumeId,
        excludeTurns: true,
        ...settings
      })
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      showNotice(error.message)
      close([...unanswered.keys()])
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
    codex = connect(found, receive, fail)
    await codex.ready
    config = await readConfig(codex, folder)
    models = await listModels(codex).catch(() => [])
    const thread = await openThread()
    if (!thread || closed) return
    threadId = thread.thread.id
    model = thread.model
    mode = modeOf(thread, thread.sandbox)
    selected = { model: options.model, effort: options.effort, mode: options.mode }
    try {
      await update(selected)
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      showNotice(error.message)
      onEvent({ type: 'refused', model, effort: thread.reasoningEffort, mode })
      return close()
    }
    opened = true
  }

  const opening = open().catch(async (error) => {
    if (error instanceof Refusal && !closed) {
      await showFailure(error)
      close()
    } else {
      fail(error)
    }
  })
  let lastChange: Promise<unknown> = opening

  async function change(patch: Partial<Options>): Promise<Partial<Options>> {
    if (!opened || closed) return {}
    const next = { ...selected, ...patch }
    await update({ ...next, mode: patch.mode ?? null })
    selected = next
    return patch.mode ? { mode } : {}
  }

  return {
    async send(uuid: string, text: string, pictures: Uint8Array[]) {
      unanswered.set(uuid, null)
      waiting.add(uuid)
      const input = [
        ...pictures.map((data) => ({
          type: 'image',
          url: `data:${pictureType(data)};base64,${Buffer.from(data).toString('base64')}`
        })),
        ...(text.trim() ? [{ type: 'text', text, text_elements: [] }] : [])
      ]
      await lastChange
      if (waiting.delete(uuid) && opened && !closed) startTurn(uuid, input)
    },
    answer(itemId: string, allow: boolean, answers?: QuestionAnswer[]) {
      settle(itemId, allow ? 'allow' : 'deny', answers)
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
      if (!activeTurn && !unanswered.size) return reportTurnEnd()
      codex.request('turn/interrupt', { threadId, turnId: activeTurn ?? '' }).catch(console.error)
    },
    close: () => close()
  }
}
