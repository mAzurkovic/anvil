import {
  filterEscalatingDefaultMode,
  query,
  resolveSettings,
  type CanUseTool,
  type EffortLevel,
  type PermissionMode,
  type PermissionResult,
  type Query,
  type SDKControlGetUsageResponse,
  type SDKMessage,
  type SDKResultMessage,
  type Settings,
  type SpawnOptions
} from '@anthropic-ai/claude-agent-sdk'
import { randomUUID, type UUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { PassThrough } from 'node:stream'
import { stripVTControlCharacters } from 'node:util'
import { pictureType } from '../files'
import { completeAction, startAction } from './actions'
import { createApproval } from './approvals'
import { killAfterTimeout, startProcess } from './processes'
import type { Terminal } from './terminal'
import { createUpdates } from './updates'

export type AgentEvent =
  | { type: 'started'; resumeId: string; model: string; mode: string }
  | { type: 'mode'; mode: string }
  | { type: 'item'; item: Item }
  | { type: 'turnEnd'; more: boolean }
  | { type: 'suggestion'; text: string }
  | { type: 'activity'; text: string | null }
  | { type: 'background'; tasks: string[] }
  | { type: 'closed'; takenBack?: string[] }

const REPLY_TIMEOUT_MS = 60_000
const LATE_ERROR_MS = 200
const ERROR_OUTPUT_LIMIT = 2048

const cannotContinue = /^(No conversation found with session ID|Failed to resume session)/

const responses: Record<'allow' | 'deny' | 'closed', PermissionResult> = {
  allow: { behavior: 'allow' },
  deny: { behavior: 'deny', message: 'The user denied this action.' },
  closed: { behavior: 'deny', message: 'The request closed before the user answered.' }
}

// A Claude Code without a conversation. It only answers questions of Anvil.
export async function openHelper(cwd: string, terminal?: Promise<Terminal>, model?: string) {
  const found = await terminal
  if (found && !found.claude) throw new Error('Anvil cannot find Claude Code.')
  return query({
    prompt: new PassThrough({ objectMode: true }),
    options: {
      cwd,
      model,
      persistSession: false,
      strictMcpConfig: true,
      settings: { disableAllHooks: true },
      env: found?.env,
      spawnClaudeCodeProcess: startProcess,
      pathToClaudeCodeExecutable: found ? found.claude : process.env.ANVIL_CLAUDE_PATH
    }
  })
}

async function ask<T>(
  cwd: string,
  terminal: Promise<Terminal> | undefined,
  request: (messages: Query) => Promise<T>,
  model?: string
) {
  const messages = await openHelper(cwd, terminal, model)
  const timer = setTimeout(() => messages.close(), REPLY_TIMEOUT_MS)
  try {
    return await request(messages)
  } finally {
    clearTimeout(timer)
    messages.close()
  }
}

export function loadModels(cwd: string, terminal?: Promise<Terminal>) {
  return ask(cwd, terminal, (messages) => messages.supportedModels())
}

// The types of the SDK do not have this request yet.
type SettingsQuery = Query & {
  getSettings(): Promise<{
    effective?: Settings
    applied?: { model: string; effort: string | null }
  }>
}

// The types of the SDK do not have this request yet.
type SideQuery = Query & {
  askSideQuestion(question: string): Promise<{ response: string } | null>
}

export function loadClaudeSettings(cwd: string, terminal?: Promise<Terminal>, model?: string) {
  return ask(cwd, terminal, (messages) => (messages as SettingsQuery).getSettings(), model)
}

// Only reads the files. Claude Code does not start in the folder before the first prompt.
export async function loadFolderSettings(folder: string) {
  return filterEscalatingDefaultMode(
    await resolveSettings({ cwd: folder, settingSources: ['project', 'local'] })
  )
}

type RateLimits = NonNullable<SDKControlGetUsageResponse['rate_limits']>

function toLimit(name: string, window: RateLimits['five_hour']): Limit[] {
  if (typeof window?.utilization !== 'number') return []
  return [{ name, percent: Math.round(window.utilization), resetsAt: window.resets_at }]
}

function extraUsage(extra: RateLimits['extra_usage']) {
  if (!extra?.is_enabled || extra.used_credits === null) return null
  const format = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: extra.currency ?? 'USD',
    trailingZeroDisplay: 'stripIfInteger'
  })
  const minorUnits = 10 ** format.resolvedOptions().maximumFractionDigits!
  return [extra.used_credits, extra.monthly_limit]
    .filter((amount) => amount !== null)
    .map((amount) => format.format(amount / minorUnits))
    .join(' of ')
}

export async function loadUsage(cwd: string, terminal?: Promise<Terminal>): Promise<PlanUsage> {
  const reply = await ask(cwd, terminal, (messages) =>
    messages.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true })
  )
  if (!reply.rate_limits_available) return { plan: null, session: null, limits: [], extra: null }
  const { rate_limits: limits, subscription_type: plan } = reply
  if (!limits) throw new Error('Claude Code did not get the plan limits.')
  const session = toLimit('Current session', limits.five_hour)
  const models = new Map([
    ['Opus', limits.seven_day_opus],
    ['Sonnet', limits.seven_day_sonnet],
    ...(limits.model_scoped ?? []).map((model) => [model.display_name, model] as const)
  ])
  return {
    plan: plan && plan[0].toUpperCase() + plan.slice(1),
    session: session[0]?.percent ?? null,
    limits: [
      ...session,
      ...toLimit('Week, all models', limits.seven_day),
      ...[...models].flatMap(([name, window]) => toLimit(`Week, ${name}`, window))
    ],
    extra: extraUsage(limits.extra_usage)
  }
}

export function start(
  {
    folder,
    resumeId,
    options,
    terminal
  }: {
    folder: string
    resumeId: string | null
    options: Options
    terminal?: Promise<Terminal>
  },
  onEvent: (event: AgentEvent) => void
) {
  const prompts = new PassThrough({ objectMode: true })
  const unanswered = new Set<string>()
  let messages: Query | undefined
  const opened = Promise.withResolvers<Query>()
  opened.promise.catch(() => {})
  let child: ReturnType<typeof startProcess> | undefined
  let errorOutput = ''
  let stopped = false
  let conversationLost = false
  let signedOut = false
  let openText: TextItem | null = null
  let root: string | undefined
  const running = new Map<string, ToolItem>()
  const approvals = new Map<
    string,
    {
      item: ApprovalItem
      input: Record<string, unknown>
      respond: (response: PermissionResult) => void
    }
  >()

  const { show, showSoon, showNow } = createUpdates((item) => onEvent({ type: 'item', item }))

  function showActivity(text: string | null) {
    onEvent({ type: 'activity', text })
  }

  function showNotice(text: string) {
    show({ id: randomUUID(), kind: 'notice', text })
  }

  const canUseTool: CanUseTool = (name, input, { signal, toolUseID, decisionReason }) =>
    new Promise((respond) => {
      const item = createApproval(name, input, root ?? folder, toolUseID, decisionReason)
      approvals.set(item.id, { item, input, respond })
      signal.addEventListener('abort', () => settle(item.id, 'closed'))
      show(item)
    })

  function settle(
    itemId: string,
    answer: keyof typeof responses,
    answers?: Record<string, string>
  ) {
    const approval = approvals.get(itemId)
    if (!approval) return
    const { item, input, respond } = approval
    approvals.delete(itemId)
    const action = running.get(item.actionId)
    if (answer === 'deny' && action) {
      running.delete(action.id)
      show({ ...action, state: 'denied' })
    }
    show({ ...item, answer })
    respond(
      answers ? { behavior: 'allow', updatedInput: { ...input, answers } } : responses[answer]
    )
  }

  function closeOpenActions() {
    for (const action of running.values()) show({ ...action, state: 'failed' })
    running.clear()
    for (const itemId of approvals.keys()) settle(itemId, 'closed')
  }

  function isConversationLost(message: SDKMessage) {
    return (
      resumeId !== null &&
      message.type === 'result' &&
      message.subtype !== 'success' &&
      message.errors.some((error) => cannotContinue.test(error))
    )
  }

  function endTurn(result: SDKResultMessage) {
    showNow()
    closeOpenActions()
    const stopped = result.terminal_reason?.startsWith('aborted_')
    if (result.is_error && !stopped) {
      const reason =
        result.subtype === 'success' ? result.result : result.errors.join('\n') || result.subtype
      showNotice(signedOut ? `${reason}\nSign in to Claude Code in the terminal.` : reason)
    }
    for (const uuid of result.user_message_uuids ?? []) unanswered.delete(uuid)
    signedOut = false
    openText = null
    onEvent({ type: 'turnEnd', more: unanswered.size > 0 })
  }

  function handle(message: SDKMessage) {
    if (message.type === 'system' && message.subtype === 'init') {
      root ??= message.cwd
      onEvent({
        type: 'started',
        resumeId: message.session_id,
        model: message.model,
        mode: message.permissionMode
      })
    } else if (message.type === 'system' && message.subtype === 'status') {
      if (message.permissionMode) onEvent({ type: 'mode', mode: message.permissionMode })
      if (message.status === 'compacting') showActivity('Making the conversation shorter')
    } else if (message.type === 'system' && message.subtype === 'api_retry') {
      showActivity('No answer from Claude. Trying again')
    } else if (message.type === 'system' && message.subtype === 'background_tasks_changed') {
      const tasks = message.tasks.filter(({ ambient }) => !ambient)
      onEvent({ type: 'background', tasks: tasks.map(({ description }) => description) })
    } else if (
      message.type === 'system' &&
      message.subtype === 'informational' &&
      message.prevent_continuation
    ) {
      showNotice(message.content)
    } else if (message.type === 'system' && message.subtype === 'local_command_output') {
      show({ id: randomUUID(), kind: 'text', text: message.content })
    } else if (message.type === 'conversation_reset') {
      show({ id: randomUUID(), kind: 'info', text: 'A new conversation started.' })
    } else if (message.type === 'stream_event') {
      const { event } = message
      if (event.type === 'content_block_start') {
        showActivity(event.content_block.type === 'text' ? 'Writing' : null)
      }
      if (event.type === 'content_block_start' && event.content_block.type === 'text') {
        openText = { id: openText?.id ?? randomUUID(), kind: 'text', text: '' }
      } else if (
        event.type === 'content_block_delta' &&
        event.delta.type === 'text_delta' &&
        openText
      ) {
        openText.text += event.delta.text
        showSoon(openText)
      }
    } else if (message.type === 'assistant' && message.error) {
      signedOut = message.error === 'authentication_failed'
    } else if (message.type === 'assistant') {
      for (const block of message.message.content) {
        if (block.type === 'text') {
          show({ id: openText?.id ?? randomUUID(), kind: 'text', text: block.text })
          openText = null
        } else if (block.type === 'tool_use') {
          const action = startAction(block, root ?? folder)
          running.set(action.id, action)
          show(action)
        }
      }
    } else if (message.type === 'user' && typeof message.message.content !== 'string') {
      for (const block of message.message.content) {
        const action = block.type === 'tool_result' && running.get(block.tool_use_id)
        if (action) {
          running.delete(action.id)
          show(completeAction(action, block, message.tool_use_result))
        }
      }
    } else if (message.type === 'result') {
      endTurn(message)
    } else if (message.type === 'prompt_suggestion') {
      onEvent({ type: 'suggestion', text: message.suggestion })
    }
  }

  function startClaude(options: SpawnOptions) {
    child = startProcess(options)
    child.stderr.setEncoding('utf8').on('data', (text) => {
      errorOutput = (errorOutput + text).slice(-ERROR_OUTPUT_LIMIT)
    })
    return child
  }

  async function reasonOf(error: unknown) {
    if (child) await once(child, 'close', { signal: AbortSignal.timeout(LATE_ERROR_MS) }).catch(() => {})
    const output = stripVTControlCharacters(errorOutput).replace(/^cli_exit_cause=.*$/gm, '').trim()
    return `${(error as Error).message}${output && `. stderr: ${output}`}`
  }

  async function run() {
    let reason = 'Claude Code stopped.'
    try {
      const found = await terminal
      if (stopped) return opened.reject(new Error(reason))
      if (found?.failure) {
        showNotice(found.failure)
        found.failure = undefined
      }
      if (found && !found.claude) {
        throw new Error(
          'Anvil cannot find Claude Code. Install it, then quit Anvil and open it again.'
        )
      }
      if (!existsSync(folder)) throw new Error(`The folder ${folder} does not exist.`)
      messages = query({
        prompt: prompts,
        options: {
          cwd: folder,
          resume: resumeId ?? undefined,
          model: options.model ?? undefined,
          effort: (options.effort as EffortLevel | null) ?? undefined,
          permissionMode: (options.mode as PermissionMode | null) ?? undefined,
          canUseTool,
          includePartialMessages: true,
          promptSuggestions: true,
          systemPrompt: { type: 'preset', preset: 'claude_code' },
          env: found?.env,
          spawnClaudeCodeProcess: startClaude,
          pathToClaudeCodeExecutable: found ? found.claude : process.env.ANVIL_CLAUDE_PATH
        }
      })
      opened.resolve(messages)
      for await (const message of messages) {
        conversationLost = isConversationLost(message)
        if (conversationLost) break
        handle(message)
      }
    } catch (error) {
      reason = await reasonOf(error)
    }
    opened.reject(new Error(reason))
    showNow()
    closeOpenActions()
    if (conversationLost) return onEvent({ type: 'closed', takenBack: [...unanswered] })
    if (unanswered.size) showNotice(reason)
    onEvent({ type: 'closed' })
  }

  run()

  return {
    send(uuid: UUID, text: string, pictures: Uint8Array[]) {
      unanswered.add(uuid)
      const content = [
        ...pictures.map((data) => ({
          type: 'image',
          source: {
            type: 'base64',
            media_type: pictureType(data),
            data: Buffer.from(data).toString('base64')
          }
        })),
        ...(text.trim() ? [{ type: 'text', text }] : [])
      ]
      prompts.write({
        type: 'user',
        uuid,
        message: { role: 'user', content: pictures.length ? content : text },
        parent_tool_use_id: null
      })
    },
    // Claude Code answers from a copy of the conversation, so the work continues.
    async askSideQuestion(question: string) {
      const reply = await ((await opened.promise) as SideQuery).askSideQuestion(question)
      if (!reply) throw new Error('Claude Code gave no answer.')
      return reply.response
    },
    answer(itemId: string, allow: boolean, answers?: Record<string, string>) {
      settle(itemId, allow ? 'allow' : 'deny', answers)
    },
    async change({ model, effort, mode }: Partial<Options>): Promise<Partial<Options>> {
      if (!messages) return {}
      if (model !== undefined) await messages.setModel(model ?? undefined)
      if (effort !== undefined) {
        await messages.applyFlagSettings({ effortLevel: effort as EffortLevel | null })
      }
      if (!mode) return {}
      const inEffect = await messages.setPermissionMode(mode as PermissionMode)
      return { mode: inEffect?.mode ?? mode }
    },
    stop() {
      if (messages) {
        messages.interrupt().catch(console.error)
      } else {
        stopped = true
        onEvent({ type: 'closed' })
      }
    },
    close() {
      stopped = true
      messages?.close()
      if (child) killAfterTimeout(child)
    }
  }
}
