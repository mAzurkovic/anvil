import { _electron, expect, test as base, type ElectronApplication, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import { createServer, type AddressInfo, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { FakeAntigravity } from './antigravity'
import { FakeCodex } from './codex'

export { expect }

const frontTitle = (page: Page) => page.locator('.tab-name[aria-current="true"] .tab-title')

export const hiddenArgs = ['-r', join(__dirname, 'hidden.cjs'), '.']

const levels = ['low', 'medium', 'high']

export const offeredModels = [
  {
    value: 'default',
    resolvedModel: 'claude-opus-5-6',
    displayName: 'Default (recommended)',
    supportedEffortLevels: [...levels, 'max'],
    supportsAutoMode: true
  },
  {
    value: 'opus',
    resolvedModel: 'claude-opus-5-6',
    displayName: 'Opus 5.6',
    supportedEffortLevels: [...levels, 'max'],
    supportsAutoMode: true
  },
  {
    value: 'sonnet',
    resolvedModel: 'claude-sonnet-5-6',
    displayName: 'Sonnet 5.6',
    supportedEffortLevels: levels
  },
  { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku 5.5' }
]

export class FakeClaude {
  starts: { pid: number; args: string[]; cwd: string; variables: string[] }[] = []
  prompts: { pid: number; text: string }[] = []
  answers: { id: string; behavior: string; message?: string; answers?: object }[] = []
  promptsBeforeStop: number[] = []
  changes: object[] = []
  sideQuestions: { id: string; question: string }[] = []
  movesToBackground = 0
  refusal?: string
  initialize?: { promptSuggestions?: boolean }
  private unread: string[] = []
  private socket?: Socket

  constructor(private conversation = 'conversation-1') {}

  connect(socket: Socket) {
    this.socket = socket
    socket.on('error', () => {})
    const lines = createInterface({ input: socket })
    // Anvil can stop the process before it reads all messages. The reader repeats the socket error.
    lines.on('error', () => {})
    lines.on('line', (line) => {
      const message = JSON.parse(line)
      if (message.pid) {
        this.starts.push(message)
        this.unread = []
      } else if (message.type === 'control_request') {
        if (message.request.subtype === 'initialize') this.initialize = message.request
        if (message.request.subtype === 'interrupt') this.promptsBeforeStop.push(this.prompts.length)
        const { subtype, model, mode, settings } = message.request
        if (subtype === 'side_question') {
          this.sideQuestions.push({ id: message.request_id, question: message.request.question })
          return
        }
        if (subtype === 'background_tasks') this.movesToBackground++
        if (subtype === 'set_model') this.changes.push({ model })
        if (subtype === 'set_permission_mode') this.changes.push({ mode })
        if (subtype === 'apply_flag_settings') this.changes.push(settings)
        this.reply(message.request_id, subtype !== 'initialize' ? this.refusal : undefined)
      } else if (message.type === 'control_response') {
        const { request_id, response } = message.response
        const { behavior, message: reason, updatedInput } = response
        this.answers.push({ id: request_id, behavior, message: reason, answers: updatedInput?.answers })
      } else if (message.type === 'user') {
        this.unread.push(message.uuid)
        this.prompts.push({ pid: this.starts.at(-1)!.pid, text: message.message.content })
      }
    })
  }

  private reply(request_id: string, error?: string) {
    const response = error ? { subtype: 'error', request_id, error } : { subtype: 'success', request_id, response: { commands: [], models: [] } }
    this.write({ type: 'control_response', response })
  }

  answerSideQuestion(text: string | null, index = this.sideQuestions.length - 1) {
    const response = { response: text, synthetic: false }
    const { id: request_id } = this.sideQuestions[index]
    this.write({ type: 'control_response', response: { subtype: 'success', request_id, response } })
  }

  private write(message: object) {
    this.socket!.write(JSON.stringify(message) + '\n')
  }

  send(message: object) {
    this.write({ uuid: randomUUID(), session_id: this.conversation, parent_tool_use_id: null, ...message })
  }

  begin(model = 'claude-opus-5-6', permissionMode = 'default') {
    const { cwd } = this.starts.at(-1)!
    this.send({ type: 'system', subtype: 'init', cwd, model, permissionMode })
  }

  changeMode(permissionMode: string) {
    this.send({ type: 'system', subtype: 'status', status: null, permissionMode })
  }

  openText() {
    const content_block = { type: 'text', text: '' }
    this.send({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block } })
  }

  addText(text: string) {
    const delta = { type: 'text_delta', text }
    this.send({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta } })
  }

  completeText(text: string, error?: string) {
    this.send({
      type: 'assistant',
      error,
      message: { role: 'assistant', content: [{ type: 'text', text }] }
    })
  }

  openNote() {
    const content_block = { type: 'thinking', thinking: '', signature: '' }
    this.send({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block } })
  }

  addNote(thinking: string) {
    const delta = { type: 'thinking_delta', thinking }
    this.send({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta } })
  }

  completeNote(thinking: string) {
    const content = [{ type: 'thinking', thinking, signature: 's' }]
    this.send({ type: 'assistant', message: { role: 'assistant', content } })
  }

  startAction(id: string, name: string, input: object) {
    this.send({
      type: 'assistant',
      message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] }
    })
  }

  requestApproval(id: string, tool_name: string, input: object, decision_reason?: string) {
    const request = { subtype: 'can_use_tool', tool_name, input, tool_use_id: id, decision_reason }
    this.write({ type: 'control_request', request_id: id, request })
  }

  askToRun(id: string, name: string, input: object, reason?: string) {
    this.startAction(id, name, input)
    this.requestApproval(id, name, input, reason)
  }

  withdrawApproval(id: string) {
    this.write({ type: 'control_cancel_request', request_id: id })
  }

  completeAction(id: string, content: string | object[], tool_use_result?: unknown) {
    this.sendActionResult({ tool_use_id: id, content }, tool_use_result)
  }

  failAction(id: string, content: string) {
    this.sendActionResult({ tool_use_id: id, content, is_error: true }, `Error: ${content}`)
  }

  private sendActionResult(result: object, tool_use_result: unknown) {
    this.send({
      type: 'user',
      message: { role: 'user', content: [{ type: 'tool_result', ...result }] },
      tool_use_result
    })
  }

  private endTurn(result: object, readCount = this.unread.length) {
    this.send({ type: 'result', user_message_uuids: this.unread.splice(0, readCount), ...result })
  }

  end(readCount?: number) {
    this.endTurn({ subtype: 'success', is_error: false, result: '' }, readCount)
  }

  answer(text: string, readCount?: number) {
    this.completeText(text)
    this.end(readCount)
  }

  runInBackground(...descriptions: string[]) {
    const tasks = descriptions.map((description) => ({ task_id: description, task_type: 'local_agent', description }))
    this.send({ type: 'system', subtype: 'background_tasks_changed', tasks })
  }

  suggest(suggestion: string) {
    this.send({ type: 'prompt_suggestion', suggestion })
  }

  fail(result: string) {
    this.endTurn({ subtype: 'success', is_error: true, result })
  }

  failToContinue(error: string) {
    this.send({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: [error] })
    this.exit(1)
  }

  endStopped(readCount?: number) {
    this.endTurn(
      {
        subtype: 'error_during_execution',
        is_error: true,
        errors: ['Stopped'],
        terminal_reason: 'aborted_streaming'
      },
      readCount
    )
  }

  exit(code: number, stderr = '') {
    this.write({ exit: code, stderr })
  }

  ignoreStop() {
    this.write({ ignoreStop: true })
  }

  close() {
    this.socket?.destroy()
  }
}

export class FakeUsage {
  requests = 0
  reply: object | Promise<object> = this.withoutLimits()

  withoutLimits() {
    return this.success({ subscription_type: null, rate_limits_available: false, rate_limits: null })
  }

  withLimits(rate_limits: object | null, subscription_type: string | null = 'max') {
    return this.success({ subscription_type, rate_limits_available: true, rate_limits })
  }

  failure() {
    return { subtype: 'error', error: 'No connection' }
  }

  private success(response: object) {
    return { subtype: 'success', response }
  }
}

export const test = base.extend<{
  claudes: FakeClaude[]
  claude: FakeClaude
  claudePort: number
  usage: FakeUsage
  usagePort: number
  codex: FakeCodex
  codexInstalled: boolean
  codexPort: number
  antigravity: FakeAntigravity
  antigravityInstalled: boolean
  antigravityPort: number
  models: object[] | null
  claudeSettings: { model: string; efforts: Record<string, string>; mode?: string } | null
  folder: string
  dataFolder: string
  launch: (...args: string[]) => Promise<ElectronApplication>
  anvil: ElectronApplication
  page: Page
}>({
  claudes: async ({}, use) => {
    await use([new FakeClaude()])
  },
  claude: async ({ claudes }, use) => {
    await use(claudes[0])
  },
  claudePort: async ({ claudes }, use) => {
    const server = createServer((socket) => claudes.at(-1)!.connect(socket)).listen(0, '127.0.0.1')
    await once(server, 'listening')
    await use((server.address() as AddressInfo).port)
    for (const claude of claudes) claude.close()
    server.close()
  },
  usage: async ({}, use) => {
    await use(new FakeUsage())
  },
  usagePort: async ({ usage }, use) => {
    const server = createHttpServer(async (_, response) => {
      usage.requests++
      response.end(JSON.stringify(await usage.reply))
    }).listen(0, '127.0.0.1')
    await once(server, 'listening')
    await use((server.address() as AddressInfo).port)
    server.closeAllConnections()
    server.close()
  },
  codex: async ({}, use) => {
    await use(new FakeCodex())
  },
  codexInstalled: [false, { option: true }],
  codexPort: async ({ codex }, use) => {
    const server = createServer((socket) => codex.connect(socket)).listen(0, '127.0.0.1')
    await once(server, 'listening')
    await use((server.address() as AddressInfo).port)
    codex.close()
    server.close()
  },
  antigravity: async ({}, use) => {
    await use(new FakeAntigravity())
  },
  antigravityInstalled: [false, { option: true }],
  antigravityPort: async ({ antigravity }, use) => {
    const server = createServer((socket) => antigravity.connect(socket)).listen(0, '127.0.0.1')
    await once(server, 'listening')
    await use((server.address() as AddressInfo).port)
    antigravity.close()
    server.close()
  },
  models: [offeredModels, { option: true }],
  claudeSettings: [null, { option: true }],
  folder: async ({}, use) => {
    const folder = await realpath(await mkdtemp(join(tmpdir(), 'anvil-')))
    await use(folder)
    await rm(folder, { recursive: true })
  },
  dataFolder: async ({}, use) => {
    const folder = await realpath(await mkdtemp(join(tmpdir(), 'anvil-data-')))
    await use(folder)
    await rm(folder, { recursive: true, maxRetries: 5 })
  },
  launch: async (
    {
      claudePort,
      usagePort,
      codexPort,
      codexInstalled,
      antigravityPort,
      antigravityInstalled,
      dataFolder,
      models,
      claudeSettings
    },
    use
  ) => {
    const launched = new Set<ElectronApplication>()
    await use(async (...args) => {
      const anvil = await _electron.launch({
        args: [...args, ...hiddenArgs, `--user-data-dir=${dataFolder}`],
        env: {
          ...(process.env as Record<string, string>),
          XDG_CACHE_HOME: join(dataFolder, 'cache'),
          XDG_CONFIG_HOME: join(dataFolder, 'config'),
          ANVIL_CLAUDE_PATH: join(__dirname, 'fake-claude.mjs'),
          ANVIL_CODEX_PATH: join(__dirname, codexInstalled ? 'fake-codex.mjs' : 'not-installed'),
          ANVIL_ANTIGRAVITY_PATH: join(
            __dirname,
            antigravityInstalled ? 'fake-antigravity.mjs' : 'not-installed'
          ),
          FAKE_CODEX_PORT: String(codexPort),
          FAKE_ANTIGRAVITY_PORT: String(antigravityPort),
          FAKE_CLAUDE_PORT: String(claudePort),
          FAKE_USAGE_PORT: String(usagePort),
          FAKE_CLAUDE_MODELS: JSON.stringify(models),
          FAKE_CLAUDE_SETTINGS: JSON.stringify(claudeSettings)
        }
      })
      launched.add(anvil)
      anvil.process().once('exit', () => launched.delete(anvil))
      return anvil
    })
    for (const anvil of launched) await quitForShutdown(anvil)
  },
  anvil: async ({ launch }, use) => {
    await use(await launch())
  },
  page: async ({ anvil }, use) => {
    await use(await anvil.firstWindow())
  }
})

export function isRunning(pid: number) {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

export async function quitForShutdown(anvil: ElectronApplication) {
  const closed = anvil.waitForEvent('close')
  await anvil.evaluate(({ powerMonitor }) => void setTimeout(() => powerMonitor.emit('shutdown')))
  await closed
}

export function clickMenuItem(anvil: ElectronApplication) {
  return anvil.evaluate(({ Menu }) => {
    const items = Menu.getApplicationMenu()!.items[0].submenu!.items
    items.find(({ label }) => label === 'Settings...')!.click()
  })
}

export const closeQuestion = (page: Page) => page.locator('.close-question')

export async function confirmClose(page: Page) {
  await closeQuestion(page).getByRole('button', { name: 'Stop and close' }).click()
  await expect(closeQuestion(page)).toHaveCount(0)
}

export async function selectFolder(anvil: ElectronApplication, page: Page, folder: string) {
  await page.locator('button.folder').filter({ visible: true }).click()
  const explorer = page.getByRole('dialog', { name: 'Select a folder' })
  await expect(explorer).toBeVisible()
  await explorer.getByRole('button', { name: 'Edit path' }).click()
  const input = explorer.getByRole('textbox', { name: 'Folder path' })
  await input.fill(folder)
  await input.press('Enter')
  await expect(input).toHaveCount(0)
  await explorer.getByRole('button', { name: 'Select', exact: true }).click()
  await expect(explorer).toHaveCount(0)
  const home = await anvil.evaluate(() => process.env.HOME ?? '')
  const shown = home && `${folder}/`.startsWith(`${home}/`) ? `~${folder.slice(home.length)}` : folder
  await expect(page.getByRole('button', { name: shown })).toBeVisible()
}

export async function sendPrompt(
  page: Page,
  agent: FakeClaude | FakeCodex | FakeAntigravity,
  text: string
) {
  const count = agent.prompts.length
  const message = page.getByRole('textbox', { name: 'Message' })
  await message.fill(text)
  await message.press('Enter')
  await expect.poll(() => agent.prompts.length).toBe(count + 1)
  await expect(frontTitle(page)).not.toHaveText('New session')
}

export async function startConversation(
  anvil: ElectronApplication,
  page: Page,
  claude: FakeClaude,
  folder: string,
  text = 'Hello'
) {
  await selectFolder(anvil, page, folder)
  await sendPrompt(page, claude, text)
  claude.begin()
}

export async function startNext(page: Page, claudes: FakeClaude[], text: string) {
  const claude = new FakeClaude(`conversation-${claudes.length + 1}`)
  claudes.push(claude)
  await page.keyboard.press('Meta+t')
  await expect(frontTitle(page)).toHaveText('New session')
  await sendPrompt(page, claude, text)
  claude.begin()
  return claude
}

export async function startIn(
  anvil: ElectronApplication,
  page: Page,
  claudes: FakeClaude[],
  folder: string,
  text: string
) {
  await mkdir(folder, { recursive: true })
  await page.locator('.sidebar .add').click()
  await expect(page.locator('.tab-title')).toHaveText(['New session'])
  const claude = new FakeClaude(`conversation-${claudes.length + 1}`)
  claudes.push(claude)
  await selectFolder(anvil, page, folder)
  await sendPrompt(page, claude, text)
  claude.begin()
  return claude
}

export const modeControl = (page: Page) =>
  page.locator('.session-options').getByRole('combobox', { name: 'Permission mode' }).filter({ visible: true })
export const modelControl = (page: Page) =>
  page.getByRole('button', { name: /^Model and effort: / }).filter({ visible: true })
export const modelMenu = (page: Page) => page.getByRole('group', { name: 'Model', exact: true })
export const provider = (page: Page, name: string) =>
  page.getByRole('group', { name: 'Provider' }).getByRole('button', { name })
export const moreModels = (page: Page) => page.getByRole('button', { name: 'More models' })
export const moreMenu = (page: Page) => page.getByRole('group', { name: 'More models' })
export const defaultModel = (page: Page) =>
  page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: /^Model: / })
export const effortControl = (page: Page) => page.getByRole('combobox', { name: 'Effort' })

async function chooseInMenu(page: Page, name: string, from?: string) {
  if (from) await provider(page, from).click()
  await modelMenu(page).getByRole('button', { name, exact: true }).click()
  await expect(modelMenu(page)).toHaveCount(0)
}

export async function selectModel(page: Page, name: string, from?: string) {
  await modelControl(page).click()
  await chooseInMenu(page, name, from)
}

export async function selectDefaultModel(page: Page, name: string, from?: string) {
  await defaultModel(page).click()
  await chooseInMenu(page, name, from)
  await expect(defaultModel(page)).toHaveAccessibleName(`Model: ${name}`)
}

export async function selectEffort(page: Page, name: string) {
  await modelControl(page).click()
  await effortControl(page).selectOption(name)
  await page.keyboard.press('Escape')
  await expect(modelMenu(page)).toHaveCount(0)
}

export async function selectMode(page: Page, name: string, wait = true) {
  await modeControl(page).selectOption(name)
  if (wait) await expect(modeControl(page).locator('option:checked')).toHaveText(name)
}

export async function expectOptions(page: Page, modelAndEffort: string, mode: string) {
  await expect(modelControl(page)).toHaveAccessibleName(`Model and effort: ${modelAndEffort}`)
  await expect(modeControl(page).locator('option:checked')).toHaveText(mode)
}

function argument(args: string[], name: string) {
  return args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1) ??
    (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
}

export function startedWith(args: string[]) {
  return ['--model', '--effort', '--permission-mode'].map((name) => argument(args, name))
}
