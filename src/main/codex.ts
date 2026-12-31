import { parsePatch } from 'diff'
import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync, realpathSync } from 'node:fs'
import { relative } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { pictureType } from '../files'
import { markLines, shortPath } from './actions'
import { cleanReason } from './approvals'
import type { AgentEvent } from './claude'
import { killAfterTimeout, startProcess } from './processes'
import type { Terminal } from './terminal'
import { createUpdates } from './updates'

export type CodexEvent =
  | AgentEvent
  | { type: 'refused'; model: string; effort: string | null; mode: string }

type SessionOptions = Pick<Options, 'model' | 'effort' | 'mode'>

interface Model {
  model: string
  displayName: string
  supportedReasoningEfforts: { reasoningEffort: string }[]
  defaultReasoningEffort: string
}

interface Config {
  approval_policy: unknown
  approvals_reviewer: string | null
  sandbox_mode: 'read-only' | 'workspace-write' | 'danger-full-access' | null
  sandbox_workspace_write: { writable_roots?: string[]; network_access?: boolean } | null
  model_reasoning_effort: string | null
}

interface Sandbox {
  type: string
  networkAccess?: unknown
  writableRoots?: string[]
}

interface Permissions {
  approvalPolicy: unknown
  approvalsReviewer: string
  cwd: string
  collaborationMode?: { mode: string } | null
}

interface OpenThread extends Permissions {
  thread: { id: string }
  model: string
  reasoningEffort: string | null
  sandbox: Sandbox
}

interface ThreadSettings extends Permissions {
  model: string
  sandboxPolicy: Sandbox
}

interface Failure {
  message: string
  additionalDetails?: string | null
  codexErrorInfo?: unknown
}

interface FileChange {
  path: string
  kind: { type: 'add' | 'delete' | 'update'; move_path?: string | null }
  diff: string
}

type ThreadItem = { id: string } & (
  | {
      type: 'agentMessage'
      text: string
      questions?: { title: string; options: string[] | null }[] | null
    }
  | { type: 'plan'; text: string }
  | { type: 'commandExecution'; command: string; status: string; aggregatedOutput: string | null }
  | { type: 'fileChange'; changes: FileChange[]; status: string }
  | { type: 'webSearch'; query: string }
  | { type: 'contextCompaction' | 'collabAgentToolCall' }
  | {
      type: 'mcpToolCall'
      server: string
      tool: string
      status: string
      result: { content: { type: string; text?: string }[] } | null
      error: { message: string } | null
    }
)

type Message = { id: number | string; params: { threadId: string; itemId: string } } & (
  | { method: 'item/started' | 'item/completed'; params: { item: ThreadItem } }
  | { method: 'item/agentMessage/delta' | 'item/plan/delta'; params: { delta: string } }
  | { method: 'error'; params: { willRetry: boolean } }
  | { method: 'turn/started'; params: { turn: { id: string } } }
  | { method: 'turn/completed'; params: { turn: { id: string; error: Failure | null } } }
  | { method: 'thread/settings/updated'; params: { threadSettings: ThreadSettings } }
  | { method: 'serverRequest/resolved'; params: { requestId: number | string } }
  | {
      method: 'item/autoApprovalReview/completed'
      params: {
        reviewId: string
        targetItemId: string | null
        review: { status: string; rationale: string | null }
        action: { type: string; target?: string; stdin?: string; permissions?: object }
      }
    }
  | {
      method: 'item/commandExecution/requestApproval'
      params: {
        kind?: string
        command?: string | null
        reason?: string | null
        networkApprovalContext?: { host: string; protocol: string } | null
        additionalPermissions?: object | null
      }
    }
  | { method: 'item/fileChange/requestApproval'; params: { reason?: string | null } }
  | {
      method: 'item/permissions/requestApproval'
      params: { reason: string | null; permissions: object }
    }
  | {
      method: 'mcpServer/elicitation/request'
      params: {
        serverName: string
        message: string
        url?: string
        _meta: { codex_approval_kind?: string; tool_name?: string; tool_params?: unknown } | null
      }
    }
)

interface LimitWindow {
  usedPercent: number
  windowDurationMins: number | null
  resetsAt: number | null
}

interface RateLimits {
  limitId: string | null
  limitName: string | null
  primary: LimitWindow | null
  secondary: LimitWindow | null
}

interface AccountReply {
  account: { type: string; planType?: string } | null
  requiresOpenaiAuth: boolean
}

interface Request extends Pick<ApprovalItem, 'title' | 'detail' | 'changes' | 'actionId'> {
  reason?: string | null
  deniedLines: ToolItem[]
  allow: object
  deny: object
}

const REPLY_TIMEOUT_MS = 60_000
const MAX_ERROR_CHARACTERS = 2000
const METHOD_NOT_FOUND = -32601

const readOnly = { type: 'readOnly', networkAccess: false }
const workspaceWrite = {
  type: 'workspaceWrite',
  writableRoots: [],
  networkAccess: false,
  excludeTmpdirEnvVar: false,
  excludeSlashTmp: false
}

const modes: Record<string, { sandboxPolicy: Sandbox; approvalsReviewer: string; mode: string }> = {
  default: { sandboxPolicy: readOnly, approvalsReviewer: 'user', mode: 'default' },
  acceptEdits: { sandboxPolicy: workspaceWrite, approvalsReviewer: 'user', mode: 'default' },
  plan: { sandboxPolicy: readOnly, approvalsReviewer: 'user', mode: 'plan' },
  auto: { sandboxPolicy: workspaceWrite, approvalsReviewer: 'auto_review', mode: 'default' }
}

const sandboxTypes = {
  'read-only': 'readOnly',
  'workspace-write': 'workspaceWrite',
  'danger-full-access': 'dangerFullAccess'
}

const separateReviews: Record<string, string> = {
  networkAccess: 'Network',
  requestPermissions: 'Permissions',
  writeStdin: 'Input'
}

const activities: Record<string, string> = {
  contextCompaction: 'Making the conversation shorter',
  collabAgentToolCall: 'Waiting for a subagent'
}

const states: Record<string, ToolItem['state']> = {
  inProgress: 'running',
  completed: 'done',
  failed: 'failed',
  declined: 'denied'
}

export class CodexMissing extends Error {
  constructor() {
    super(
      'ChatGPT needs Codex, which is not installed. Install Codex, then quit Anvil and open it again.'
    )
  }
}

class Refusal extends Error {}

function connect(
  terminal: Terminal | undefined,
  onMessage: (message: Message) => void = () => {},
  onExit: (error: Error) => void = () => {}
) {
  const file = terminal ? terminal.codex : (process.env.ANVIL_CODEX_PATH ?? 'codex')
  if (!file) throw new CodexMissing()
  const child = startProcess(
    { command: file, args: ['app-server'], cwd: '/', env: terminal?.env ?? process.env },
    ({ stdin }) => stdin?.end()
  )
  const replies = new Map<number, { resolve: (result: any) => void; reject: (error: Error) => void }>()
  let requestCount = 0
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
    let message
    try {
      message = JSON.parse(line)
    } catch (error) {
      return console.error(error)
    }
    if (message.method) return onMessage(message)
    const reply = replies.get(message.id)
    replies.delete(message.id)
    if (message.error) reply?.reject(new Refusal(message.error.message))
    else reply?.resolve(message.result)
  }

  function write(message: object) {
    child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  function request<T>(method: string, params: object) {
    return new Promise<T>((resolve, reject) => {
      if (failure) return reject(failure)
      const id = requestCount++
      replies.set(id, { resolve, reject })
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
    end(error.code === 'ENOENT' ? new CodexMissing() : error)
  )
  child.on('close', () =>
    end(new Error(`ChatGPT stopped.\n${stripVTControlCharacters(errors)}`.trim()))
  )

  const clientInfo = { name: 'anvil', title: 'Anvil', version: app.getVersion() }
  const capabilities = { experimentalApi: true, requestAttestation: false }

  return {
    ready: request('initialize', { clientInfo, capabilities }).then(() =>
      write({ method: 'initialized' })
    ),
    request,
    respond: (id: Message['id'], result: object) => write({ id, result }),
    refuse: (id: Message['id'], message: string) =>
      write({ id, error: { code: METHOD_NOT_FOUND, message } }),
    close() {
      if (failure) return
      child.stdin.end()
      killAfterTimeout(child)
    }
  }
}

type Connection = ReturnType<typeof connect>

async function ask<T>(
  terminal: Promise<Terminal> | undefined,
  question: (codex: Connection) => Promise<T>
) {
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

async function listModels(codex: Connection) {
  const models: Model[] = []
  let cursor: string | null = null
  do {
    const page: { data: Model[]; nextCursor: string | null } =
      await codex.request('model/list', { cursor })
    models.push(...page.data)
    cursor = page.nextCursor
  } while (cursor)
  return models
}

async function readConfig(codex: Connection, folder: string) {
  return (await codex.request<{ config: Config }>('config/read', { cwd: folder })).config
}

function effortLevels({ supportedReasoningEfforts }: Model) {
  return supportedReasoningEfforts.map(({ reasoningEffort }) => reasoningEffort)
}

function supportedEffort(models: Model[], name: string | null, wanted: (string | null)[]) {
  const model = models.find(({ model }) => model === name)
  const effort = wanted.find((level) => level && (!model || effortLevels(model).includes(level)))
  return effort ?? model?.defaultReasoningEffort ?? null
}

function realPath(path: string) {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

function isInside(path: string, folder: string) {
  return !`${relative(realPath(folder), realPath(path))}/`.startsWith('../')
}

function modeOf(
  { approvalPolicy, approvalsReviewer, cwd, collaborationMode }: Permissions,
  { type, networkAccess, writableRoots = [] }: Sandbox
) {
  if (type === 'dangerFullAccess' && approvalPolicy === 'never') return 'fullAccess'
  if (approvalPolicy !== 'on-request' || networkAccess) return 'custom'
  if (writableRoots.some((path) => !isInside(path, cwd))) return 'custom'
  const reviewer = approvalsReviewer === 'user' ? 'user' : 'auto_review'
  const match = Object.entries(modes).find(
    ([, mode]) =>
      mode.sandboxPolicy.type === type &&
      mode.approvalsReviewer === reviewer &&
      mode.mode === (collaborationMode?.mode ?? 'default')
  )
  return match?.[0] ?? 'custom'
}

function configuredMode(config: Config, cwd: string) {
  const { approval_policy, approvals_reviewer, sandbox_mode, sandbox_workspace_write } = config
  if (!approval_policy || !sandbox_mode) return null
  const writes = sandbox_mode === 'workspace-write' ? sandbox_workspace_write : null
  const mode = modeOf(
    { approvalPolicy: approval_policy, approvalsReviewer: approvals_reviewer ?? 'user', cwd },
    {
      type: sandboxTypes[sandbox_mode],
      networkAccess: writes?.network_access,
      writableRoots: writes?.writable_roots
    }
  )
  return approvals_reviewer || ['fullAccess', 'custom'].includes(mode) ? mode : null
}

export function loadModels(terminal?: Promise<Terminal>) {
  return ask(terminal, async (codex) =>
    (await listModels(codex)).map((model) => ({
      value: model.model,
      displayName: model.displayName,
      supportedEffortLevels: effortLevels(model).length ? effortLevels(model) : undefined
    }))
  )
}

export function loadCodexSettings(
  folder: string,
  terminal: Promise<Terminal> | undefined,
  model: string | null
): Promise<Options> {
  return ask(terminal, async (codex) => {
    const config = await readConfig(codex, folder)
    const effort = supportedEffort(await listModels(codex), model, [config.model_reasoning_effort])
    return { agent: 'codex', model, effort, mode: configuredMode(config, folder) }
  })
}

function periodName(minutes: number | null) {
  if (!minutes) return 'Limit'
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'}`
  const days = Math.round(hours / 24)
  if (days === 7) return 'Week'
  return `${days} ${days === 1 ? 'day' : 'days'}`
}

function limitWindows({ primary, secondary }: RateLimits) {
  return [primary, secondary]
    .filter((window) => window !== null)
    .sort((a, b) => (a.windowDurationMins ?? Infinity) - (b.windowDurationMins ?? Infinity))
}

export function loadUsage(terminal?: Promise<Terminal>): Promise<PlanUsage> {
  return ask(terminal, async (codex) => {
    const { account, requiresOpenaiAuth } = await codex.request<AccountReply>('account/read', {})
    if (!account && requiresOpenaiAuth) throw new Error('Codex is not signed in.')
    if (account?.type !== 'chatgpt') return { plan: null, session: null, limits: [], extra: null }
    const { rateLimits, rateLimitsByLimitId } = await codex.request<{
      rateLimits: RateLimits
      rateLimitsByLimitId: Record<string, RateLimits> | null
    }>('account/rateLimits/read', {})
    const others = Object.entries(rateLimitsByLimitId ?? {}).filter(
      ([id]) => id !== rateLimits.limitId
    )
    const toLimits = (limits: RateLimits, name?: string) =>
      limitWindows(limits).map(({ usedPercent, windowDurationMins, resetsAt }) => ({
        name: [periodName(windowDurationMins), name].filter(Boolean).join(', '),
        percent: Math.round(usedPercent),
        resetsAt: resetsAt === null ? null : new Date(resetsAt * 1000).toISOString()
      }))
    const main = toLimits(rateLimits)
    const plan = account.planType?.replaceAll('_', ' ')
    return {
      plan: plan && plan !== 'unknown' ? plan[0].toUpperCase() + plan.slice(1) : null,
      session: main[0]?.percent ?? null,
      limits: [...main, ...others.flatMap(([id, limits]) => toLimits(limits, limits.limitName ?? id))],
      extra: null
    }
  })
}

function changedLines({ kind, diff }: FileChange): Change[] {
  if (kind.type === 'add') return [{ lines: markLines('+', diff) }]
  if (kind.type === 'delete') return [{ lines: markLines('-', diff) }]
  const patch = diff.replace(/\n\nMoved to: .*$/s, '')
  try {
    return parsePatch(patch).flatMap(({ hunks }) =>
      hunks.map(({ lines }) => ({ lines: lines.filter((line) => line[0] !== '\\') }))
    )
  } catch {
    return [{ lines: patch.split('\n') }]
  }
}

function changeTitle({ path, kind: { type, move_path } }: FileChange, folder: string) {
  const name = shortPath(path, folder)
  if (move_path) return `Move ${name} to ${shortPath(move_path, folder)}`
  return `${{ add: 'Create', delete: 'Delete', update: 'Edit' }[type]} ${name}`
}

function describeChanges(changes: FileChange[], folder: string) {
  const files = changes.map((change) => ({
    title: changeTitle(change, folder),
    parts: changedLines(change).filter(({ lines }) => lines.length)
  }))
  if (files.length === 1) {
    const [{ title, parts }] = files
    return { title: `${title}?`, detail: title, changes: parts.length ? parts : undefined }
  }
  return {
    title: files.length ? `Change ${files.length} files?` : 'Change files?',
    detail: 'ChatGPT did not say which files.',
    changes: files.length
      ? files.flatMap(({ title, parts: [first = { lines: [] }, ...rest] }) => [
          { ...first, file: title },
          ...rest
        ])
      : undefined
  }
}

function fileLines(id: string, changes: FileChange[], state: ToolItem['state'], folder: string) {
  return changes.map(
    (change, index): ToolItem => ({
      id: `${id}-${index}`,
      kind: 'tool',
      name: change.kind.type === 'add' ? 'Write' : 'Edit',
      summary: shortPath(change.kind.move_path ?? change.path, folder),
      state,
      changes: state === 'done' ? changedLines(change) : undefined
    })
  )
}

function toLines(item: ThreadItem, completed: boolean, folder: string): ToolItem[] {
  const { id } = item
  if (item.type === 'fileChange') return fileLines(id, item.changes, states[item.status], folder)
  if (item.type === 'commandExecution') {
    const output = item.aggregatedOutput ?? undefined
    return [{ id, kind: 'tool', name: 'Bash', summary: item.command, state: states[item.status], output }]
  }
  if (item.type === 'webSearch') {
    const state = completed ? 'done' : 'running'
    return [{ id, kind: 'tool', name: 'WebSearch', summary: item.query, state }]
  }
  if (item.type === 'mcpToolCall') {
    const text = item.result?.content.flatMap(({ text }) => text ?? []).join('\n')
    return [{
      id,
      kind: 'tool',
      name: `mcp__${item.server}__${item.tool}`,
      summary: '',
      state: states[item.status],
      output: item.error?.message ?? text
    }]
  }
  return []
}

function messageText(item: ThreadItem) {
  if (item.type === 'plan') return item.text
  if (item.type !== 'agentMessage') return ''
  const questions = (item.questions ?? []).map(({ title, options }) =>
    [title, ...(options ?? []).map((option) => `- ${option}`)].join('\n')
  )
  return [item.text, ...questions].filter(Boolean).join('\n\n')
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
    options: SessionOptions
    terminal?: Promise<Terminal>
  },
  onEvent: (event: CodexEvent) => void
) {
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
  let opened = false
  let closed = false

  const { show, showSoon, showNow } = createUpdates((item) => onEvent({ type: 'item', item }))

  function showActivity(text: string | null) {
    onEvent({ type: 'activity', text })
  }

  function showNotice(text: string) {
    show({ id: randomUUID(), kind: 'notice', text })
  }

  function showText(id: string, text: string) {
    if (text) show({ id, kind: 'text', text })
  }

  function refuseAction(id: string, lines: ToolItem[]) {
    refused.add(id)
    const action = running.get(id)
    running.delete(id)
    for (const line of action ? [action] : lines) show({ ...line, state: 'denied' })
  }

  function settle(itemId: string, answer: 'allow' | 'deny' | 'closed') {
    const approval = approvals.get(itemId)
    if (!approval) return
    const { item, requestId, request } = approval
    approvals.delete(itemId)
    if (answer === 'deny') refuseAction(item.actionId, request.deniedLines)
    show({ ...item, answer })
    if (answer !== 'closed') codex.respond(requestId, request[answer])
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
    onEvent({ type: 'turnEnd', more: activeTurn !== undefined || unanswered.size > 0 })
  }

  async function completeTurn({ id, error }: { id: string; error: Failure | null }) {
    closeOpenActions(threadId)
    endedTurns.add(id)
    if (activeTurn === id) activeTurn = undefined
    for (const [uuid, turnId] of unanswered) if (turnId === id) unanswered.delete(uuid)
    if (error) await showFailure(error)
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

  function toRequest(message: Message): Request | undefined {
    const line = (id: string, name: string, summary: string): ToolItem => ({
      id, kind: 'tool', name, summary, state: 'denied'
    })
    if (message.method === 'item/commandExecution/requestApproval') {
      const { kind, itemId, command, reason, networkApprovalContext: network, additionalPermissions } =
        message.params
      const isInput = kind === 'writeStdin'
      const actionId = isInput ? randomUUID() : itemId
      const name = isInput ? 'Input' : network ? 'Network' : 'Bash'
      const address = network && `${network.protocol}://${network.host}`
      const permissions =
        additionalPermissions && `Extra permissions: ${JSON.stringify(additionalPermissions, null, 2)}`
      return {
        title: isInput
          ? 'Send this input?'
          : address ? 'Allow internet access?' : 'Run this command?',
        detail: [address ?? command, permissions].filter(Boolean).join('\n\n'),
        actionId,
        reason,
        deniedLines: [line(actionId, name, address ?? command ?? '')],
        allow: { decision: 'accept' },
        deny: { decision: 'decline' }
      }
    }
    if (message.method === 'item/fileChange/requestApproval') {
      const { itemId, reason } = message.params
      const changes = fileChanges.get(itemId) ?? []
      return {
        ...describeChanges(changes, folder),
        actionId: itemId,
        reason,
        deniedLines: fileLines(itemId, changes, 'denied', folder),
        allow: { decision: 'accept' },
        deny: { decision: 'decline' }
      }
    }
    if (message.method === 'item/permissions/requestApproval') {
      const { itemId, reason, permissions } = message.params
      return {
        title: 'Allow these permissions?',
        detail: JSON.stringify(permissions, null, 2),
        actionId: itemId,
        reason,
        deniedLines: [line(itemId, 'Permissions', JSON.stringify(permissions))],
        allow: { permissions, scope: 'turn' },
        deny: { permissions: {}, scope: 'turn' }
      }
    }
    if (message.method !== 'mcpServer/elicitation/request') return
    const { serverName, message: title, _meta } = message.params
    if (_meta?.codex_approval_kind !== 'mcp_tool_call') return
    const name = `mcp__${serverName}__${_meta.tool_name}`
    const actionId =
      [...running.values()].findLast((action) => action.name === name)?.id ?? randomUUID()
    return {
      title,
      detail: JSON.stringify(_meta.tool_params ?? {}, null, 2),
      actionId,
      deniedLines: [line(actionId, name, '')],
      allow: { action: 'accept', content: null, _meta: null },
      deny: { action: 'decline', content: null, _meta: null }
    }
  }

  function answerRequest(message: Message) {
    const request = toRequest(message)
    if (request) {
      const { title, detail, changes, actionId, reason } = request
      const item: ApprovalItem = {
        id: randomUUID(),
        kind: 'approval',
        actionId,
        title,
        detail,
        changes,
        reason: cleanReason(reason ?? ''),
        answer: null
      }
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
          approvalPolicy: 'on-request',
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
    const settings = { config: { 'tools.experimental_request_user_input.enabled': false } }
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
      if (!activeTurn && !unanswered.size) return reportTurnEnd()
      codex.request('turn/interrupt', { threadId, turnId: activeTurn ?? '' }).catch(console.error)
    },
    close: () => close()
  }
}
