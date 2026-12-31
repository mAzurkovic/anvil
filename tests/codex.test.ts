import type { ElectronApplication, Page } from '@playwright/test'
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import {
  closeQuestion,
  confirmClose,
  defaultModel,
  effortControl,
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
import { codexModels, readOnly, workspaceWrite, type FakeCodex } from './codex'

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

  test('a Codex session says how to continue', async ({ launch, dataFolder, folder }) => {
    let anvil = await launch()
    await expect(message(await anvil.firstWindow())).toBeVisible()
    await anvil.close()
    const database = new DatabaseSync(join(dataFolder, 'anvil-dev.db'))
    database.exec("INSERT OR REPLACE INTO setting VALUES ('agent', 'codex'), ('model', 'gpt-sol')")
    database.exec('DELETE FROM workspace; DELETE FROM session')
    database.close()
    anvil = await launch()
    const page = await anvil.firstWindow()
    await selectFolder(anvil, page, folder)
    await send(page, 'Hello')
    await expect(alert(page)).toHaveText(
      `${missing} Install Codex, then quit Anvil and open it again.`
    )
    await expect(working(page)).toHaveCount(0)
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

  test('the tab and search show the ChatGPT icon', async ({ page }) => {
    await selectModel(page, 'GPT-6.1 Sol', 'ChatGPT')
    await expect(page.locator('.tab').getByRole('img', { name: 'ChatGPT' })).toBeVisible()
    await page.keyboard.press('Meta+k')
    await expect(page.getByRole('option').getByRole('img', { name: 'ChatGPT' })).toBeVisible()
  })

  test('reads each page of the model list', async ({ launch, codex }) => {
    codex.replies['model/list'] = ({ cursor }) =>
      cursor ? { data: [codexModels[1]], nextCursor: null } : { data: [codexModels[0]], nextCursor: 'b' }
    const page = await (await launch()).firstWindow()
    await modelControl(page).click()
    await provider(page, 'ChatGPT').click()
    await expect(modelMenu(page).getByRole('button')).toHaveText([
      'GPT-6.1 Sol', 'GPT-6.1 Luna'
    ])
  })

  for (const [reason, fail] of [
    ['lists no models', (codex: FakeCodex) => {
      codex.replies['model/list'] = () => ({ data: [], nextCursor: null })
    }],
    ['refuses the request', (codex: FakeCodex) => codex.refuse('model/list', 'No connection')]
  ] as const) {
    test(`says that Anvil cannot get the models when Codex ${reason}`, async ({ launch, codex }) => {
      fail(codex)
      const page = await (await launch()).firstWindow()
      await modelControl(page).click()
      await provider(page, 'ChatGPT').click()
      await expect(modelMenu(page)).toHaveText('Anvil cannot get the models from ChatGPT.')
    })
  }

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

  test('without a selection, Codex uses the settings of the user', async ({
    anvil, page, codex, folder
  }) => {
    codex.settings.approvalPolicy = 'untrusted'
    codex.replies['config/read'] = () => ({ config: { model_reasoning_effort: 'high' } })
    await prepare(anvil, page, folder)
    await expectOptions(page, 'GPT-6.1 Sol, High effort', 'Default')
    await sendToCodex(page, codex, 'Hello')
    expect(codex.sent('config/read')).toContainEqual({ cwd: folder })
    expect(codex.sent('thread/start')).toEqual([{
      cwd: folder,
      config: { 'tools.experimental_request_user_input.enabled': false }
    }])
    expect(codex.sent('thread/settings/update')).toEqual([
      { threadId: 'thread-1', model: 'gpt-sol', effort: 'high' }
    ])
    await expectOptions(page, 'GPT-6.1 Sol, High effort', 'Custom')
    await expect(modeControl(page).locator('option:not([hidden])')).toHaveText([
      'Ask', 'Accept edits', 'Plan', 'Auto'
    ])
  })

  const workspaceSettings = {
    approval_policy: 'on-request', approvals_reviewer: 'user', sandbox_mode: 'workspace-write'
  }
  for (const [reason, config, name] of [
    [
      'full access without questions',
      { approval_policy: 'never', sandbox_mode: 'danger-full-access' },
      'Full access'
    ],
    ['only reading', { ...workspaceSettings, sandbox_mode: 'read-only' }, 'Ask'],
    [
      'internet access',
      { ...workspaceSettings, sandbox_workspace_write: { network_access: true } },
      'Custom'
    ],
    [
      'changes outside the folder',
      { ...workspaceSettings, sandbox_workspace_write: { writable_roots: ['/outside'] } },
      'Custom'
    ],
    ['no reviewer', { ...workspaceSettings, approvals_reviewer: null }, 'Default']
  ] as const) {
    test(`a new session shows ${name} when the Codex settings have ${reason}`, async ({
      anvil, page, codex, folder
    }) => {
      codex.replies['config/read'] = () => ({ config: { model_reasoning_effort: 'high', ...config } })
      await prepare(anvil, page, folder)
      await expectOptions(page, 'GPT-6.1 Sol, High effort', name)
    })
  }

  test('uses the default effort of the model when the model lacks the effort of the user', async ({
    anvil, page, codex, folder
  }) => {
    codex.replies['config/read'] = () => ({ config: { model_reasoning_effort: 'ultra' } })
    await selectFolder(anvil, page, folder)
    await selectModel(page, 'GPT-6.1 Luna', 'ChatGPT')
    await expectOptions(page, 'GPT-6.1 Luna, Low effort', 'Default')
    await sendToCodex(page, codex, 'Hello')
    expect(codex.sent('thread/settings/update')[0].effort).toBe('low')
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

  test('a prompt waits for the changes that the user selected before it', async ({
    anvil, page, codex, folder
  }) => {
    await prepare(anvil, page, folder)
    await modeControl(page).selectOption('Accept edits')
    await sendToCodex(page, codex, 'Hello')
    codex.answer('Hi')
    await expect(working(page)).toHaveCount(0)
    const update = codex.replies['thread/settings/update']
    codex.replies['thread/settings/update'] = async (params) => {
      await new Promise((resolve) => setTimeout(resolve, 500))
      return update(params)
    }
    await selectEffort(page, 'High')
    await modeControl(page).selectOption('Ask')
    await sendToCodex(page, codex, 'Next')
    const ofSession = codex.requests.filter(({ method }) => /^(thread|turn)\//.test(method))
    expect(ofSession.slice(-3)).toMatchObject([
      { method: 'thread/settings/update', params: { effort: 'high' } },
      { method: 'thread/settings/update', params: { sandboxPolicy: readOnly } },
      { method: 'turn/start' }
    ])
    expect(codex.settings.sandboxPolicy).toEqual(readOnly)
  })

  test('a prompt that waits for a refused change keeps the old mode', async ({
    anvil, page, codex, folder
  }) => {
    await begin(anvil, page, codex, folder)
    codex.answer('Hi')
    await expect(working(page)).toHaveCount(0)
    const { promise, reject } = Promise.withResolvers<object>()
    codex.replies['thread/settings/update'] = () => promise
    await modeControl(page).selectOption('Accept edits')
    await send(page, 'Next')
    await expect(working(page)).toBeVisible()
    expect(codex.prompts).toEqual(['Hello'])
    reject(new Error('The sandbox is not allowed'))
    await expect(alert(page)).toHaveText('The sandbox is not allowed')
    await expect.poll(() => codex.prompts).toEqual(['Hello', 'Next'])
    expect(codex.settings.sandboxPolicy).toEqual(readOnly)
    await expectOptions(page, 'GPT-6.1 Sol, Medium effort', 'Ask')
  })

  test('shows the old mode when a turn starts before Codex refuses the change', async ({
    anvil, page, codex, folder
  }) => {
    codex.replies['turn/start'] = () => ({ turn: { id: 'turn-1' } })
    await prepare(anvil, page, folder)
    await sendToCodex(page, codex, 'Hello')
    const { promise, reject } = Promise.withResolvers<object>()
    codex.replies['thread/settings/update'] = () => promise
    await modeControl(page).selectOption('Accept edits')
    await expect.poll(() => codex.sent('thread/settings/update')).toHaveLength(2)
    codex.beginTurn('turn-1')
    codex.say('Hi')
    await expect(answers(page)).toHaveText('Hi')
    reject(new Error('The sandbox is not allowed'))
    await expect(alert(page)).toHaveText('The sandbox is not allowed')
    await expectOptions(page, 'GPT-6.1 Sol, Medium effort', 'Ask')
  })

  test('a new model and effort do not change the mode', async ({ anvil, page, codex, folder }) => {
    await begin(anvil, page, codex, folder)
    await selectEffort(page, 'Ultra')
    await expectOptions(page, 'GPT-6.1 Sol, Ultra effort', 'Ask')
    await selectModel(page, 'GPT-6.1 Luna')
    await expectOptions(page, 'GPT-6.1 Luna, Low effort', 'Ask')
    await modelControl(page).click()
    await expect(effortControl(page).locator('option:not([hidden])')).toHaveText(['Low', 'High'])
    expect(codex.sent('thread/settings/update').slice(1, 3)).toEqual([
      { threadId: 'thread-1', model: 'gpt-sol', effort: 'ultra' },
      { threadId: 'thread-1', model: 'gpt-luna', effort: 'low' }
    ])
  })

  test('shows the limits that Codex reports', async ({ anvil, page, codex, folder }) => {
    await begin(anvil, page, codex, folder)
    const shown = modeControl(page).locator('option:checked')
    for (const [settings, name] of [
      [{ sandboxPolicy: { type: 'dangerFullAccess' }, approvalPolicy: 'never' }, 'Full access'],
      [{ sandboxPolicy: workspaceWrite, approvalPolicy: 'on-request' }, 'Accept edits'],
      [{ sandboxPolicy: { ...workspaceWrite, networkAccess: true } }, 'Custom'],
      [{ sandboxPolicy: { ...workspaceWrite, writableRoots: [join(folder, 'inside')] } }, 'Accept edits'],
      [{ sandboxPolicy: { ...workspaceWrite, writableRoots: ['/outside'] } }, 'Custom'],
      [{ sandboxPolicy: readOnly, collaborationMode: { mode: 'plan' } }, 'Plan'],
      [{ approvalPolicy: 'never' }, 'Custom']
    ] as const) {
      codex.applySettings(settings)
      await expect(shown).toHaveText(name)
    }
  })

  test('a refused change keeps the value and shows the reason', async ({ anvil, page, codex, folder }) => {
    await begin(anvil, page, codex, folder)
    codex.refuse('thread/settings/update', 'The sandbox is not allowed')
    await modeControl(page).selectOption('Accept edits')
    await expect(alert(page)).toHaveText('The sandbox is not allowed')
    await expectOptions(page, 'GPT-6.1 Sol, Medium effort', 'Ask')
  })

  test('does not send the prompt when Codex refuses the options', async ({ anvil, page, codex, folder }) => {
    codex.refuse('thread/settings/update', 'The model is not allowed')
    await selectFolder(anvil, page, folder)
    await selectModel(page, 'GPT-6.1 Luna', 'ChatGPT')
    await selectEffort(page, 'High')
    await modeControl(page).selectOption('Auto')
    await send(page, 'Hello')
    await expect(alert(page)).toHaveText('The model is not allowed')
    await expect(working(page)).toHaveCount(0)
    await expectOptions(page, 'GPT-6.1 Sol, Medium effort', 'Ask')
    expect(codex.prompts).toEqual([])
  })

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

  test('questions show as text', async ({ anvil, page, codex, folder }) => {
    await begin(anvil, page, codex, folder)
    codex.completeItem({
      type: 'agentMessage', id: 'a', text: 'Before I start',
      questions: [{ title: 'Which color?', options: ['Red', 'Blue'] }]
    })
    await expect(answers(page)).toContainText('Which color?')
    await expect(answers(page).getByRole('listitem')).toHaveText(['Red', 'Blue'])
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

  test('a denied file change shows as denied, without changed lines', async ({
    anvil, page, codex, folder
  }) => {
    await begin(anvil, page, codex, folder)
    const item = {
      type: 'fileChange', id: 'f',
      changes: [{ path: join(folder, 'new.txt'), kind: { type: 'add' }, diff: 'one\n' }]
    }
    codex.startItem({ ...item, status: 'inProgress' })
    const id = codex.request('item/fileChange/requestApproval', { itemId: 'f' })
    await expect(approval(page).locator('.approval-title')).toHaveText('Create new.txt?')
    await approval(page).getByRole('button', { name: 'Deny' }).click()
    await expect.poll(() => codex.answers).toEqual([{ id, result: { decision: 'decline' } }])
    codex.completeItem({ ...item, status: 'declined' })
    codex.answer('OK')
    await expect(answers(page)).toHaveText('OK')
    await page.getByRole('button', { name: /^Worked for/ }).click()
    await expect(lines(page)).toHaveText('Writenew.txtdenied')
    await expect(page.locator('.action-box')).toHaveCount(0)
  })

  test('the approval of a helper agent shows its file changes', async ({ anvil, page, codex, folder }) => {
    await begin(anvil, page, codex, folder)
    const changes = [{ path: join(folder, 'new.txt'), kind: { type: 'add' }, diff: 'one\ntwo\n' }]
    codex.startItem({ type: 'fileChange', id: 'f', changes, status: 'inProgress' }, { threadId: 'helper' })
    codex.request('item/fileChange/requestApproval', { threadId: 'helper', itemId: 'f' })
    await expect(approval(page).locator('.approval-title')).toHaveText('Create new.txt?')
    await expect(approval(page).locator('.added')).toHaveText(['+one', '+two'])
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

  test('denied input has its own line, and the command that runs keeps its result', async ({
    anvil, page, codex, folder
  }) => {
    await begin(anvil, page, codex, folder)
    codex.startItem(command('c', 'npm init', 'inProgress'))
    codex.request('item/commandExecution/requestApproval', {
      kind: 'writeStdin', itemId: 'c', approvalId: 'a', command: 'yes'
    })
    await expect(approval(page).locator('.approval-title')).toHaveText('Send this input?')
    await expect(approval(page).locator('pre')).toHaveText('yes')
    await approval(page).getByRole('button', { name: 'Deny' }).click()
    await page.locator('.group').click()
    await expect(lines(page)).toHaveText(['Bashnpm initrunning', 'Inputyesdenied'])
    codex.notify('item/autoApprovalReview/completed', {
      reviewId: 'r', targetItemId: 'c', review: { status: 'denied', rationale: null },
      action: { type: 'writeStdin', stdin: 'no' }
    })
    await expect(lines(page)).toHaveText(['Bashnpm initrunning', 'Inputyesdenied', 'Inputnodenied'])
    codex.completeItem(command('c', 'npm init', 'failed'))
    await expect(lines(page).first()).toHaveText('Bashnpm initfailed')
  })

  test('closes an approval that Codex withdraws', async ({ anvil, page, codex, folder }) => {
    await begin(anvil, page, codex, folder)
    const requestId = codex.request('item/commandExecution/requestApproval', { itemId: 'c', command: 'ls' })
    await expect(approval(page)).toBeVisible()
    codex.notify('serverRequest/resolved', { requestId })
    await expect(approval(page)).toHaveCount(0)
    expect(codex.answers).toEqual([])
  })

  test('declines a form and shows its text, and refuses an unknown request', async ({
    anvil, page, codex, folder
  }) => {
    await begin(anvil, page, codex, folder)
    const form = codex.request('mcpServer/elicitation/request', {
      serverName: 'docs', mode: 'form', message: 'What is your name?', _meta: null
    })
    await expect(answers(page)).toHaveText('What is your name?')
    const unknown = codex.request('item/tool/call', { itemId: 'x' })
    await expect.poll(() => codex.answers).toEqual([
      { id: form, result: { action: 'decline', content: null, _meta: null } },
      { id: unknown, error: { code: -32601, message: 'Anvil does not support item/tool/call.' } }
    ])
  })

  test('shows what the Codex reviewer refuses', async ({ anvil, page, codex, folder }) => {
    await begin(anvil, page, codex, folder)
    const review = (status: string) => ({ status, rationale: 'Not safe' })
    const network = { type: 'networkAccess', target: 'https://example.com' }
    codex.notify('item/autoApprovalReview/completed', {
      reviewId: 'r0', targetItemId: null, review: review('approved'), action: network
    })
    codex.notify('item/autoApprovalReview/completed', {
      reviewId: 'r1', targetItemId: null, review: review('denied'), action: network
    })
    await expect(lines(page)).toHaveText('Networkhttps://example.comdenied')
    await expect(page.locator('.action-box')).toHaveText('Not safe')
    codex.say('Next')
    codex.notify('item/autoApprovalReview/completed', {
      reviewId: 'r2', targetItemId: 'c', review: review('timedOut'), action: { type: 'command' }
    })
    codex.completeItem(command('c', 'rm -rf build', 'failed'))
    await expect(lines(page).nth(1)).toHaveText('Bashrm -rf builddenied')
  })

  test('sends a picture with its text', async ({ anvil, page, codex, folder }) => {
    await prepare(anvil, page, folder)
    const picture = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
    await message(page).evaluate((field, picture) => {
      const bytes = Uint8Array.from(atob(picture), (letter) => letter.charCodeAt(0))
      const data = new DataTransfer()
      data.items.add(new File([bytes], 'a.png', { type: 'image/png' }))
      field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }))
    }, picture)
    await expect(page.locator('.prompt-box img')).toBeVisible()
    await sendToCodex(page, codex, 'What is this?')
    expect(codex.sent('turn/start')).toEqual([{
      threadId: 'thread-1',
      input: [
        { type: 'image', url: expect.stringMatching(/^data:image\/png;base64,iVBOR/) },
        { type: 'text', text: 'What is this?', text_elements: [] }
      ]
    }])
  })

  test('reads a prompt during a turn, and stays busy until each prompt has an answer', async ({
    anvil, page, codex, folder
  }) => {
    await begin(anvil, page, codex, folder)
    await sendToCodex(page, codex, 'More')
    codex.answer('Both')
    await expect(answers(page)).toHaveText('Both')
    await expect(working(page)).toHaveCount(0)

    const { promise, resolve } = Promise.withResolvers<object>()
    await sendToCodex(page, codex, 'Third')
    await expect(working(page)).toBeVisible()
    const id = codex.turn
    codex.replies['turn/start'] = () => promise
    await sendToCodex(page, codex, 'Late')
    codex.answer('Done')
    await expect(answers(page).last()).toHaveText('Done')
    await expect(working(page)).toBeVisible()
    resolve({ turn: { id } })
    await expect(working(page)).toHaveCount(0)
    expect(codex.prompts).toEqual(['Hello', 'More', 'Third', 'Late'])
    expect(codex.sent('thread/start')).toHaveLength(1)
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

  for (const during of [false, true]) {
    test(`Stop cancels a prompt that waits for a change ${during ? 'during' : 'between'} turns`, async ({
      anvil, page, codex, folder
    }) => {
      await begin(anvil, page, codex, folder)
      if (!during) {
        codex.answer('Hi')
        await expect(working(page)).toHaveCount(0)
      }
      const update = codex.replies['thread/settings/update']
      const { promise, resolve } = Promise.withResolvers<void>()
      codex.replies['thread/settings/update'] = async (params) => {
        await promise
        return update(params)
      }
      await modeControl(page).selectOption('Accept edits')
      await send(page, 'Delete the old files')
      await page.getByRole('button', { name: 'Stop' }).click()
      if (during) {
        await expect.poll(() => codex.sent('turn/interrupt')).toHaveLength(1)
        codex.end()
      }
      await expect(working(page)).toHaveCount(0)
      resolve()
      await expectOptions(page, 'GPT-6.1 Sol, Medium effort', 'Accept edits')
      await sendToCodex(page, codex, 'Next')
      expect(codex.prompts).toEqual(['Hello', 'Next'])
      codex.answer('Done')
      await expect(answers(page).last()).toHaveText('Done')
      await expect(working(page)).toHaveCount(0)
    })
  }

  test('Stop works before the turn has an ID', async ({ anvil, page, codex, folder }) => {
    codex.replies['turn/start'] = () => new Promise(() => {})
    await prepare(anvil, page, folder)
    await sendToCodex(page, codex, 'Hello')
    await page.getByRole('button', { name: 'Stop' }).click()
    await expect.poll(() => codex.sent('turn/interrupt')).toEqual([{ threadId: 'thread-1', turnId: '' }])
  })

  test('Stop before the conversation exists ends Codex', async ({ anvil, page, codex, folder }) => {
    codex.replies['thread/start'] = () => new Promise(() => {})
    await prepare(anvil, page, folder)
    await send(page, 'Hello')
    await expect.poll(() => codex.sent('thread/start')).toHaveLength(1)
    const pid = codex.sessionPid!
    await page.getByRole('button', { name: 'Stop' }).click()
    await expect(working(page)).toHaveCount(0)
    await expect(alert(page)).toHaveCount(0)
    await expect.poll(() => isRunning(pid)).toBe(false)
  })

  test('the status line shows what ChatGPT does, and nothing after the turn', async ({
    anvil, page, codex, folder
  }) => {
    await begin(anvil, page, codex, folder)
    await expect(working(page)).toHaveText(/^Thinking\d+s$/)
    await expect(working(page).locator('i').first()).toHaveCSS('background-color', 'rgb(91, 101, 112)')
    codex.notify('item/agentMessage/delta', { itemId: 'a', delta: 'I run the tests.' })
    await expect(working(page)).toContainText('Writing')
    codex.completeItem({ type: 'agentMessage', id: 'a', text: 'I run the tests.' })
    await expect(working(page)).toContainText('Thinking')
    codex.startItem(command('c', 'npm test', 'inProgress'))
    await expect(working(page)).toContainText('Running a command')
    codex.completeItem(command('c', 'npm test', 'completed', 'ok'))
    codex.startItem({ type: 'collabAgentToolCall', id: 'h' })
    await expect(working(page)).toContainText('Waiting for a subagent')
    codex.completeItem({ type: 'collabAgentToolCall', id: 'h' })
    codex.startItem({ type: 'contextCompaction', id: 's' })
    await expect(working(page)).toContainText('Making the conversation shorter')
    codex.completeItem({ type: 'contextCompaction', id: 's' })
    codex.notify('error', { error: { message: 'Reconnecting' }, willRetry: true })
    await expect(working(page)).toContainText('No answer from ChatGPT. Trying again')
    codex.startItem(command('d', 'npm start', 'inProgress'))
    await expect(working(page)).toContainText('Running a command')
    codex.notify('item/agentMessage/delta', { itemId: 'b', delta: 'Last words' })
    codex.end()
    await expect(working(page)).toHaveCount(0)
    await expect(page.locator('.working-dot')).toHaveCount(0)
    await expect(answers(page).last()).toHaveText('Last words')
    await sendToCodex(page, codex, 'Next')
    await expect(working(page)).toHaveText(/^Thinking\d+s$/)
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
      config: { 'tools.experimental_request_user_input.enabled': false }
    }])
    expect(codex.sent('thread/settings/update')[2]).toEqual({
      threadId: 'thread-1', model: 'gpt-sol', effort: 'medium', ...modeSettings(readOnly, 'gpt-sol', 'medium', 'plan')
    })
  })

  test('asks before a new conversation, and keeps the prompt and the options', async ({
    launch, codex, folder
  }) => {
    let anvil = await launch()
    let page = await anvil.firstWindow()
    await prepare(anvil, page, folder)
    await modeControl(page).selectOption('Auto')
    await sendToCodex(page, codex, 'Hello')
    codex.answer('Hi')
    await expect(answers(page)).toHaveText('Hi')
    await anvil.close()

    codex.refuse('thread/resume', 'no rollout found')
    anvil = await launch()
    page = await anvil.firstWindow()
    await send(page, 'Again')
    await expect(alert(page)).toHaveText('no rollout found')
    const question = page.getByRole('region', { name: 'Start a new conversation?' })
    await expect(question).toContainText('ChatGPT cannot continue this conversation.')
    await expect(message(page)).toHaveValue('Again')
    await question.getByRole('button', { name: 'Start new conversation' }).click()
    await expect.poll(() => codex.prompts).toEqual(['Hello', 'Again'])
    await expectOptions(page, 'GPT-6.1 Sol, Medium effort', 'Auto')
  })

  test.describe('when Claude Code does not work', () => {
    test.use({ models: null })

    test('a Codex session answers', async ({ anvil, page, codex, folder }) => {
      await begin(anvil, page, codex, folder)
      codex.answer('Hi')
      await expect(answers(page)).toHaveText('Hi')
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

  test('ends a Codex process that does not stop by itself', async ({ anvil, page, codex, folder }) => {
    await begin(anvil, page, codex, folder)
    const pid = codex.sessionPid!
    codex.hang()
    codex.say('Hi')
    await expect(answers(page)).toHaveText('Hi')
    await page.keyboard.press('Meta+w')
    await confirmClose(page)
    await page.waitForTimeout(3000)
    expect(isRunning(pid)).toBe(true)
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

  test('says that the folder does not exist', async ({ anvil, page, codex }) => {
    await prepare(anvil, page, '/no-such-folder')
    await send(page, 'Hello')
    await expect(alert(page)).toHaveText('The folder /no-such-folder does not exist.')
    await expect(working(page)).toHaveCount(0)
    expect(codex.sent('thread/start')).toEqual([])
  })

  test('does not offer the commands and files of Claude Code', async ({ anvil, page, codex, folder }) => {
    await prepare(anvil, page, folder)
    const offered = () => page.evaluate(async () => {
      const { front } = await window.anvil.getState()
      return [await window.anvil.complete(front, '/'), await window.anvil.complete(front, '@s')]
    })
    expect(await offered()).toEqual([[], []])
    await message(page).pressSequentially('/ship')
    await sendToCodex(page, codex, '/ship @src/login.ts')
    expect(await offered()).toEqual([[], []])
    expect(codex.prompts).toEqual(['/ship @src/login.ts'])
  })

  test('shows the format of a prompt, and Codex gets the text as it is', async ({
    anvil, page, codex, folder
  }) => {
    await prepare(anvil, page, folder)
    const text = '- **Bold** and `code`'
    await message(page).fill(text)
    await expect(page.locator('.draft .draft-bold')).toHaveText('**Bold**')
    await sendToCodex(page, codex, text)
    await expect(page.locator('.prompt strong')).toHaveText('Bold')
    await expect(page.locator('.prompt code')).toHaveText('code')
    expect(codex.prompts).toEqual([text])
  })

  test('shows a link in a sent message, and Codex gets the text as it is', async ({
    anvil, page, codex, folder
  }) => {
    await prepare(anvil, page, folder)
    await sendToCodex(page, codex, 'Read https://example.com/a.')
    await expect(page.locator('.prompt').getByRole('link')).toHaveText('https://example.com/a')
    expect(codex.prompts).toEqual(['Read https://example.com/a.'])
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

  test('updates after a turn, and keeps the numbers after a failure', async ({
    launch, codex, folder
  }) => {
    giveLimits(codex, 10)
    const anvil = await launch()
    const page = await anvil.firstWindow()
    await begin(anvil, page, codex, folder)
    await expect(ring(page)).toHaveAccessibleName('Usage: 10%')
    giveLimits(codex, 20)
    codex.answer('Hi')
    await expect(ring(page)).toHaveAccessibleName('Usage: 20%')
    codex.refuse('account/rateLimits/read', 'No connection')
    await ring(page).click()
    await expect(section(page, 'ChatGPT').getByText(/^Last update/)).toBeVisible()
    await expect(ring(page)).toHaveAccessibleName('Usage: 20%')
  })

  test('says that an API key has no plan limits', async ({ page, codex }) => {
    await ring(page).click()
    await expect(section(page, 'ChatGPT')).toHaveText('ChatGPTChatGPT gives no plan limits for this account.')
    expect(codex.sent('account/rateLimits/read')).toEqual([])
    await page.keyboard.press('Escape')
    await selectModel(page, 'GPT-6.1 Sol', 'ChatGPT')
    await expect(ring(page)).toHaveAccessibleName('Usage')
  })

  test('says that it cannot get the usage', async ({ launch, codex }) => {
    codex.replies['account/read'] = () => ({ account: null, requiresOpenaiAuth: true })
    const page = await (await launch()).firstWindow()
    await ring(page).click()
    await expect(section(page, 'ChatGPT')).toHaveText('ChatGPTAnvil cannot get the usage from ChatGPT.')
  })
})
