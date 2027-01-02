import type { ElectronApplication, Page } from '@playwright/test'
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import {
  closeQuestion,
  confirmClose,
  defaultModel,
  expect,
  expectOptions,
  isRunning,
  modeControl,
  modelControl,
  modelMenu,
  provider,
  quitForShutdown,
  selectDefaultModel,
  selectEffort,
  selectFolder,
  selectModel,
  sendPrompt,
  startConversation,
  startedWith,
  test
} from './anvil'
import { readOnly, workspaceWrite, type FakeCodex } from './codex'

const message = (page: Page) => page.getByRole('textbox', { name: 'Message' }).filter({ visible: true })
const answers = (page: Page) => page.locator('.answer')
const lines = (page: Page) => page.locator('.action-line')
const working = (page: Page) => page.locator('.work-status').filter({ visible: true })
const alert = (page: Page) => page.locator('.notice')
const approval = (page: Page) => page.locator('.approval')
const ring = (page: Page) => page.getByRole('button', { name: /^Usage/ })
const section = (page: Page, name: string) =>
  page.getByRole('group', { name: 'Usage' }).getByRole('region', { name })
const setting = (page: Page, name: string) =>
  page.getByRole('dialog', { name: 'Settings' }).getByRole('combobox', { name })
const settingsButton = (page: Page) => page.getByRole('button', { name: 'Settings', exact: true })

const missing = 'ChatGPT needs Codex, which is not installed.'

function modeSettings(
  sandboxPolicy: object, model: string, effort: string, mode = 'default', reviewer = 'user'
) {
  return {
    approvalPolicy: 'on-request',
    approvalsReviewer: reviewer,
    sandboxPolicy,
    collaborationMode: {
      mode,
      settings: { model, reasoning_effort: effort, developer_instructions: null }
    }
  }
}

async function send(page: Page, text: string) {
  await message(page).fill(text)
  await message(page).press('Enter')
}

async function sendToCodex(page: Page, codex: FakeCodex, text: string) {
  const { length } = codex.prompts
  await send(page, text)
  await expect.poll(() => codex.prompts.length).toBe(length + 1)
}

async function prepare(anvil: ElectronApplication, page: Page, folder: string) {
  await selectFolder(anvil, page, folder)
  await selectModel(page, 'GPT-6.1 Sol', 'ChatGPT')
}

async function begin(anvil: ElectronApplication, page: Page, codex: FakeCodex, folder: string) {
  await prepare(anvil, page, folder)
  await sendToCodex(page, codex, 'Hello')
  await expect(modeControl(page).locator('option:checked')).toHaveText('Ask')
}

const command = (id: string, text: string, status: string, aggregatedOutput: string | null = null) => ({
  type: 'commandExecution', id, command: text, status, aggregatedOutput
})

test.describe('without Codex', () => {
  test('the menus say that it is not installed, and Claude Code works', async ({
    anvil, page, claude, folder
  }) => {
    await modelControl(page).click()
    await provider(page, 'ChatGPT').click()
    await expect(modelMenu(page)).toHaveText(missing)
    await expect(modelMenu(page).getByRole('button')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await settingsButton(page).click()
    await defaultModel(page).click()
    await provider(page, 'ChatGPT').click()
    await expect(modelMenu(page)).toHaveText(missing)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await ring(page).click()
    await expect(section(page, 'ChatGPT')).toHaveText(`ChatGPT${missing}`)
    await page.keyboard.press('Escape')
    await startConversation(anvil, page, claude, folder)
    claude.answer('Hi')
    await expect(answers(page)).toHaveText('Hi')
  })
})

test('data from before Codex stays on Claude Code', async ({ launch, claude, dataFolder, folder }) => {
  let anvil = await launch()
  let page = await anvil.firstWindow()
  await selectModel(page, 'Opus 5.6')
  await startConversation(anvil, page, claude, folder)
  claude.answer('Hi')
  await expect(answers(page)).toHaveText('Hi')
  await anvil.close()
  const database = new DatabaseSync(join(dataFolder, 'anvil-dev.db'))
  database.exec("ALTER TABLE session DROP COLUMN agent; DELETE FROM setting WHERE key = 'agent'")
  database.close()
  anvil = await launch()
  page = await anvil.firstWindow()
  await expect(page.locator('.tab').getByRole('img', { name: 'Claude Code' })).toBeVisible()
  await sendPrompt(page, claude, 'Again')
  expect(startedWith(claude.starts[1].args)).toEqual(['opus', undefined, undefined])
})

test.describe('with Codex', () => {
  test.use({ codexInstalled: true })

  test('a new session offers both providers, and a sent session only the models of its own', async ({
    anvil, page, codex, folder
  }) => {
    await modelControl(page).click()
    const models = modelMenu(page).getByRole('button')
    await expect(models).toHaveText(['Default model', 'Opus 5.6', 'Sonnet 5.6', 'Haiku 5.5'])
    await provider(page, 'ChatGPT').click()
    await expect(models).toHaveText(['GPT-6.1 Sol', 'GPT-6.1 Luna'])
    await page.keyboard.press('Escape')
    await begin(anvil, page, codex, folder)
    await modelControl(page).click()
    await expect(models).toHaveText(['GPT-6.1 Sol', 'GPT-6.1 Luna'])
    await expect(page.getByRole('group', { name: 'Provider' })).toHaveCount(0)
    expect(codex.args.every((args) => args.join() === 'app-server')).toBe(true)
  })

  test('a Codex model can be the default, and one without the effort resets it', async ({
    anvil, page, codex, folder
  }) => {
    codex.replies['config/read'] = () => ({
      config: {
        model_reasoning_effort: 'high',
        approval_policy: 'on-request',
        approvals_reviewer: 'user',
        sandbox_mode: 'workspace-write'
      }
    })
    await settingsButton(page).click()
    await expect(defaultModel(page)).toHaveAccessibleName('Model: Default')
    await selectDefaultModel(page, 'GPT-6.1 Sol', 'ChatGPT')
    await expect(setting(page, 'Effort').locator('option:checked')).toHaveText('High (from ChatGPT)')
    await expect(setting(page, 'Permission mode').locator('option:checked')).toHaveText(
      'Accept edits (from ChatGPT)'
    )
    await setting(page, 'Effort').selectOption('Ultra')
    await setting(page, 'Permission mode').selectOption('Auto')
    await selectDefaultModel(page, 'GPT-6.1 Luna')
    await expect(setting(page, 'Effort').locator('option:checked')).toHaveText('High (from ChatGPT)')
    await page.keyboard.press('Escape')
    await expectOptions(page, 'GPT-6.1 Luna, High effort', 'Auto')
    await selectFolder(anvil, page, folder)
    await sendToCodex(page, codex, 'Hello')
    expect(codex.sent('thread/settings/update')).toEqual([{
      threadId: 'thread-1',
      model: 'gpt-luna',
      effort: 'high',
      ...modeSettings(workspaceWrite, 'gpt-luna', 'high', 'default', 'auto_review')
    }])
  })

  for (const [name, mode, sandboxPolicy, collaboration, reviewer] of [
    ['Ask', 'Ask', readOnly, 'default', 'user'],
    ['Accept edits', 'Accept edits', workspaceWrite, 'default', 'user'],
    ['Plan', 'Plan', readOnly, 'plan', 'user'],
    ['Auto', 'Auto', workspaceWrite, 'default', 'auto_review']
  ] as const) {
    test(`${name} sends its settings before, during and between turns`, async ({
      anvil, page, codex, folder
    }) => {
      const expected = {
        threadId: 'thread-1',
        model: 'gpt-sol',
        effort: 'high',
        ...modeSettings(sandboxPolicy, 'gpt-sol', 'high', collaboration, reviewer)
      }
      await prepare(anvil, page, folder)
      await selectEffort(page, 'High')
      await modeControl(page).selectOption(mode)
      await sendToCodex(page, codex, 'Hello')
      const updates = () => codex.sent('thread/settings/update')
      expect(updates()).toEqual([expected])
      await expectOptions(page, 'GPT-6.1 Sol, High effort', mode)

      const other = mode === 'Ask' ? 'Plan' : 'Ask'
      await modeControl(page).selectOption(other)
      await expect.poll(updates).toHaveLength(2)
      await expectOptions(page, 'GPT-6.1 Sol, High effort', other)
      codex.answer('Hi')
      await expect(working(page)).toHaveCount(0)
      await modeControl(page).selectOption(mode)
      await expect.poll(updates).toHaveLength(3)
      expect(updates()[2]).toEqual(expected)
      await expectOptions(page, 'GPT-6.1 Sol, High effort', mode)
    })
  }

  test('the answer and the plan grow while they arrive', async ({ anvil, page, codex, folder }) => {
    await begin(anvil, page, codex, folder)
    codex.notify('item/agentMessage/delta', { itemId: 'a', delta: 'One' })
    await expect(answers(page)).toHaveText('One')
    codex.notify('item/agentMessage/delta', { itemId: 'a', delta: ' two\u2028three' })
    await expect(answers(page)).toHaveText(/One two\s*three/)
    codex.notify('unknown/notification', {})
    codex.notify('item/agentMessage/delta', { threadId: 'helper', itemId: 'h', delta: 'Helper' })
    codex.completeItem({ type: 'agentMessage', id: 'a', text: 'Final' })
    codex.notify('item/plan/delta', { itemId: 'p', delta: 'Step' })
    await expect(answers(page)).toHaveText(['Final', 'Step'])
    codex.completeItem({ type: 'plan', id: 'p', text: 'Step 1' })
    codex.end()
    await expect(answers(page)).toHaveText(['Final', 'Step 1'])
    await expect(working(page)).toHaveCount(0)
    await expect(approval(page)).toHaveCount(0)
  })

  test('shows commands, searches and tools with their results', async ({ anvil, page, codex, folder }) => {
    await begin(anvil, page, codex, folder)
    codex.startItem(command('c1', "/bin/zsh -lc 'ls'", 'inProgress'))
    await expect(lines(page)).toHaveText("Bash/bin/zsh -lc 'ls'running")
    codex.completeItem(command('c1', "/bin/zsh -lc 'ls'", 'completed', 'a.txt'))
    await expect(lines(page)).toHaveText("Bash/bin/zsh -lc 'ls'done")
    await lines(page).click()
    await expect(page.locator('.action-box')).toHaveText('a.txt')
    codex.say('Next')
    codex.startItem({ type: 'webSearch', id: 'w', query: 'anvil' })
    codex.completeItem({ type: 'webSearch', id: 'w', query: 'anvil' })
    await expect(lines(page).nth(1)).toHaveText('WebSearchanvildone')
    codex.say('Then')
    codex.completeItem({
      type: 'mcpToolCall', id: 'm', server: 'docs', tool: 'read', status: 'failed',
      result: null, error: { message: 'No page' }
    })
    await expect(lines(page).nth(2)).toHaveText('mcp__docs__readfailed')
    await expect(page.locator('.action-box').last()).toHaveText('No page')
  })

  test('approves many files with their changes, and shows a line for each file', async ({
    anvil, page, codex, folder
  }) => {
    await begin(anvil, page, codex, folder)
    const changes = [
      { path: join(folder, 'new.txt'), kind: { type: 'add' }, diff: 'one\ntwo\n' },
      { path: join(folder, 'old.txt'), kind: { type: 'delete' }, diff: 'gone\n' },
      {
        path: join(folder, 'a.txt'),
        kind: { type: 'update', move_path: join(folder, 'b.txt') },
        diff: `@@ -1,2 +1,2 @@\n same\n-before\n+after\n\n\nMoved to: ${join(folder, 'b.txt')}`
      }
    ]
    const item = { type: 'fileChange', id: 'f', changes }
    codex.startItem({ ...item, status: 'inProgress' })
    const id = codex.request('item/fileChange/requestApproval', { itemId: 'f', reason: 'Needs\nwrite' })
    await expect(approval(page).locator('.approval-title')).toHaveText('Change 3 files?')
    await expect(approval(page).locator('.change-file')).toHaveText([
      'Create new.txt', 'Delete old.txt', 'Move a.txt to b.txt'
    ])
    await expect(approval(page).locator('.added')).toHaveText(['+one', '+two', '+after'])
    await expect(approval(page).locator('.removed')).toHaveText(['-gone', '-before'])
    await expect(approval(page).locator('.approval-reason')).toHaveText('Needs write')
    await approval(page).getByRole('button', { name: 'Allow' }).click()
    await expect.poll(() => codex.answers).toEqual([{ id, result: { decision: 'accept' } }])
    codex.completeItem({ ...item, status: 'completed' })
    await page.getByRole('button', { name: /edited 3 files/i }).click()
    await expect(lines(page)).toHaveText(['Writenew.txtdone', 'Editold.txtdone', 'Editb.txtdone'])
  })

  const permissions = { network: { enabled: true }, fileSystem: null }
  for (const [name, method, params, title, detail, line, allowed, denied] of [
    [
      'a command', 'item/commandExecution/requestApproval',
      { itemId: 'c', command: 'rm -rf build' },
      'Run this command?', 'rm -rf build', 'Bashrm -rf builddenied',
      { decision: 'accept' }, { decision: 'decline' }
    ],
    [
      'internet access', 'item/commandExecution/requestApproval',
      { itemId: 'c', networkApprovalContext: { host: 'example.com', protocol: 'https' } },
      'Allow internet access?', 'https://example.com', 'Networkhttps://example.comdenied',
      { decision: 'accept' }, { decision: 'decline' }
    ],
    [
      'permissions', 'item/permissions/requestApproval',
      { itemId: 'c', permissions, reason: null },
      'Allow these permissions?', JSON.stringify(permissions, null, 2),
      `Permissions${JSON.stringify(permissions)}denied`,
      { permissions, scope: 'turn' }, { permissions: {}, scope: 'turn' }
    ],
    [
      'a tool', 'mcpServer/elicitation/request',
      {
        serverName: 'docs', message: 'Allow docs to run tool "send"?',
        _meta: { codex_approval_kind: 'mcp_tool_call', tool_name: 'send', tool_params: { to: 'all' } }
      },
      'Allow docs to run tool "send"?', JSON.stringify({ to: 'all' }, null, 2), 'mcp__docs__senddenied',
      { action: 'accept', content: null, _meta: null }, { action: 'decline', content: null, _meta: null }
    ]
  ] as const) {
    for (const [thread, threadId] of [['the session', 'thread-1'], ['a helper agent', 'helper']]) {
      test(`waits for the answer to ${name} of ${thread}`, async ({ anvil, page, codex, folder }) => {
        await begin(anvil, page, codex, folder)
        const first = codex.request(method, { ...params, threadId })
        await expect(approval(page).locator('.approval-title')).toHaveText(title)
        await expect(approval(page).locator('pre')).toHaveText(detail)
        expect(codex.answers).toEqual([])
        await approval(page).getByRole('button', { name: 'Allow' }).click()
        await expect.poll(() => codex.answers).toEqual([{ id: first, result: allowed }])
        await expect(approval(page)).toHaveCount(0)
        const second = codex.request(method, { ...params, threadId })
        await approval(page).getByRole('button', { name: 'Deny' }).click()
        await expect.poll(() => codex.answers[1]).toEqual({ id: second, result: denied })
        await expect(lines(page)).toHaveText(line)
      })
    }
  }

  test('a denied command that runs already shows as denied', async ({ anvil, page, codex, folder }) => {
    await begin(anvil, page, codex, folder)
    codex.startItem(command('c', 'curl example.com', 'inProgress'))
    codex.request('item/commandExecution/requestApproval', {
      itemId: 'c', networkApprovalContext: { host: 'example.com', protocol: 'https' }
    })
    await approval(page).getByRole('button', { name: 'Deny' }).click()
    codex.completeItem(command('c', 'curl example.com', 'failed', 'blocked'))
    codex.say('Next')
    await expect(answers(page)).toHaveText('Next')
    await expect(lines(page)).toHaveText('Bashcurl example.comdenied')
  })

  test('closes an approval that Codex withdraws', async ({ anvil, page, codex, folder }) => {
    await begin(anvil, page, codex, folder)
    const requestId = codex.request('item/commandExecution/requestApproval', { itemId: 'c', command: 'ls' })
    await expect(approval(page)).toBeVisible()
    codex.notify('serverRequest/resolved', { requestId })
    await expect(approval(page)).toHaveCount(0)
    expect(codex.answers).toEqual([])
  })

  test('Stop ends the turn, and the next prompt continues', async ({ anvil, page, codex, folder }) => {
    await begin(anvil, page, codex, folder)
    codex.startItem(command('c', 'sleep 60', 'inProgress'))
    await expect(lines(page)).toBeVisible()
    await page.getByRole('button', { name: 'Stop' }).click()
    await expect.poll(() => codex.sent('turn/interrupt')).toEqual([
      { threadId: 'thread-1', turnId: 'turn-1' }
    ])
    codex.end()
    await expect(working(page)).toHaveCount(0)
    await expect(alert(page)).toHaveCount(0)
    await sendToCodex(page, codex, 'Next')
    codex.answer('Hi')
    await expect(answers(page)).toHaveText('Hi')
    expect(codex.sent('thread/start')).toHaveLength(1)
  })

  test('shows why Codex stopped, and continues the conversation', async ({ anvil, page, codex, folder }) => {
    await begin(anvil, page, codex, folder)
    codex.request('item/commandExecution/requestApproval', { itemId: 'c', command: 'ls' })
    await expect(approval(page)).toBeVisible()
    codex.exit(1, '\u001b[31mout of memory\u001b[0m\n')
    await expect(alert(page)).toHaveText('ChatGPT stopped.\nout of memory')
    await expect(approval(page)).toHaveCount(0)
    await expect(working(page)).toHaveCount(0)
    codex.turn = undefined
    await sendToCodex(page, codex, 'Again')
    expect(codex.sent('thread/resume')).toMatchObject([{ threadId: 'thread-1' }])
  })

  test('shows an error of a turn, and how to sign in', async ({ anvil, page, codex, folder }) => {
    await begin(anvil, page, codex, folder)
    codex.end({ message: 'Overloaded', codexErrorInfo: 'serverOverloaded', additionalDetails: 'Try later' })
    await expect(alert(page)).toHaveText('Overloaded\nTry later')
    await expect(working(page)).toHaveCount(0)
    await sendToCodex(page, codex, 'Again')
    codex.end({ message: 'Expired', codexErrorInfo: 'unauthorized', additionalDetails: null })
    await expect(alert(page).nth(1)).toHaveText('Expired\nSign in to ChatGPT: run `codex login` in the terminal.')
    codex.replies['account/read'] = () => ({ account: null, requiresOpenaiAuth: true })
    codex.refuse('turn/start', 'No credentials')
    await send(page, 'Third')
    await expect(alert(page).nth(2)).toHaveText('No credentials\nSign in to ChatGPT: run `codex login` in the terminal.')
    await expect(working(page)).toHaveCount(0)
  })

  test('after a restart, Codex gets the same conversation and options', async ({ launch, codex, folder }) => {
    let anvil = await launch()
    let page = await anvil.firstWindow()
    await begin(anvil, page, codex, folder)
    codex.beginTurn(codex.turn!)
    codex.say('Started')
    await expect(page.locator('.answer')).toHaveText('Started')
    await modeControl(page).selectOption('Plan')
    await expect.poll(() => codex.sent('thread/settings/update')).toHaveLength(2)
    await expectOptions(page, 'GPT-6.1 Sol, Medium effort', 'Plan')
    const pid = codex.sessionPid!
    await quitForShutdown(anvil)
    expect(isRunning(pid)).toBe(false)
    codex.turn = undefined

    anvil = await launch()
    page = await anvil.firstWindow()
    await expect(page.getByText('Anvil quit before ChatGPT finished.')).toBeVisible()
    await expectOptions(page, 'GPT-6.1 Sol, Medium effort', 'Plan')
    await sendToCodex(page, codex, 'Again')
    expect(codex.sent('thread/resume')).toEqual([{
      threadId: 'thread-1',
      excludeTurns: true,
      config: { 'tools.experimental_request_user_input.enabled': true }
    }])
    expect(codex.sent('thread/settings/update')[2]).toEqual({
      threadId: 'thread-1', model: 'gpt-sol', effort: 'medium', ...modeSettings(readOnly, 'gpt-sol', 'medium', 'plan')
    })
  })

  test('asks before a close stops Codex, and ends its process after a yes', async ({
    anvil, page, codex, folder
  }) => {
    await begin(anvil, page, codex, folder)
    const pid = codex.sessionPid!
    await page.keyboard.press('Meta+w')
    await expect(closeQuestion(page)).toContainText('"Hello" is still working.')
    await closeQuestion(page).getByRole('button', { name: 'Cancel' }).click()
    await expect(closeQuestion(page)).toHaveCount(0)
    codex.say('Still here')
    await expect(answers(page)).toHaveText('Still here')
    expect(isRunning(pid)).toBe(true)
    await page.keyboard.press('Meta+w')
    await confirmClose(page)
    await expect.poll(() => isRunning(pid)).toBe(false)
  })

  test('asks before a quit stops Codex, and gives it 5 seconds to stop its commands', async ({
    anvil, page, codex, folder
  }) => {
    await begin(anvil, page, codex, folder)
    const pid = codex.sessionPid!
    codex.hang()
    codex.say('Hi')
    await expect(answers(page)).toHaveText('Hi')
    await anvil.evaluate(({ app }) => void setTimeout(() => app.quit()))
    await expect(closeQuestion(page)).toContainText('Stop 1 agent and quit?')
    const exited = once(anvil.process(), 'exit')
    const start = Date.now()
    await closeQuestion(page).getByRole('button', { name: 'Stop and quit' }).click()
    expect(await exited).toEqual([0, null])
    expect(Date.now() - start).toBeGreaterThan(3500)
    expect(isRunning(pid)).toBe(false)
  })
})

test.describe('usage of Codex', () => {
  test.use({ codexInstalled: true })
  const window = (usedPercent: number, windowDurationMins: number) => ({
    usedPercent, windowDurationMins, resetsAt: Math.floor(new Date().setHours(14, 0, 0, 0) / 1000)
  })

  function giveLimits(codex: FakeCodex, percent: number) {
    codex.replies['account/read'] = () => ({
      account: { type: 'chatgpt', planType: 'plus' }, requiresOpenaiAuth: true
    })
    codex.replies['account/rateLimits/read'] = () => {
      const rateLimits = {
        limitId: 'codex', limitName: null, primary: window(40, 10_080), secondary: window(percent, 300)
      }
      const other = { limitId: 'spark', limitName: 'Spark', primary: window(7, 10_080), secondary: null }
      return { rateLimits, rateLimitsByLimitId: { codex: rateLimits, spark: other } }
    }
  }

  test('shows each limit, and the ring shows the agent on the screen', async ({ launch, codex, usage }) => {
    giveLimits(codex, 85.4)
    usage.reply = usage.withLimits({ five_hour: { utilization: 19, resets_at: null } })
    const page = await (await launch()).firstWindow()
    await expect(ring(page)).toHaveAccessibleName('Usage: 19%')
    await ring(page).click()
    await expect(section(page, 'ChatGPT').getByRole('listitem')).toHaveText([
      '5 hours85%Resets 14:00', 'Week40%Resets 14:00', 'Week, Spark7%Resets 14:00'
    ])
    await expect(section(page, 'ChatGPT')).toContainText('Plus')
    await expect(section(page, 'Claude Code').getByRole('listitem')).toHaveText(['Current session19%'])
    await page.keyboard.press('Escape')
    await selectModel(page, 'GPT-6.1 Sol', 'ChatGPT')
    await expect(ring(page)).toHaveAccessibleName('Usage: 85%')
  })
})
