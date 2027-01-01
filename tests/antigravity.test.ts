import type { ElectronApplication, Page } from '@playwright/test'
import { join } from 'node:path'
import {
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
  test
} from './anvil'
import type { FakeAntigravity } from './antigravity'

const message = (page: Page) => page.getByRole('textbox', { name: 'Message' }).filter({ visible: true })
const listedModes = (page: Page) => modeControl(page).locator('option:not([hidden])')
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

const missing = 'Antigravity needs agy, which is not installed.'
const signedOut = 'Sign in to Antigravity: run `agy` in the terminal.'

async function prepare(anvil: ElectronApplication, page: Page, folder: string, model = 'Gemini Neon') {
  await selectFolder(anvil, page, folder)
  await selectModel(page, model, 'Antigravity')
}

async function begin(
  anvil: ElectronApplication,
  page: Page,
  antigravity: FakeAntigravity,
  folder: string,
  model = 'Gemini Neon'
) {
  await prepare(anvil, page, folder, model)
  await sendPrompt(page, antigravity, 'Hello')
}

test.describe('without Antigravity', () => {
  test('the menus and usage say that agy is not installed, and Claude Code works', async ({
    anvil, page, claude, folder
  }) => {
    await modelControl(page).click()
    await provider(page, 'Antigravity').click()
    await expect(modelMenu(page)).toHaveText(missing)
    await expect(modelMenu(page).getByRole('button')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await settingsButton(page).click()
    await defaultModel(page).click()
    await provider(page, 'Antigravity').click()
    await expect(modelMenu(page)).toHaveText(missing)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await ring(page).click()
    await expect(section(page, 'Antigravity')).toHaveText(`Antigravity${missing}`)
    await page.keyboard.press('Escape')
    await startConversation(anvil, page, claude, folder)
    claude.answer('Hi')
    await expect(answers(page)).toHaveText('Hi')
  })
})

test.describe('when Antigravity is signed out', () => {
  test.use({ antigravityInstalled: true })

  test('the menus and usage tell the user to sign in', async ({ launch, antigravity }) => {
    antigravity.authRequired = true
    antigravity.usageReply = {
      stderr: 'Error: Please sign in to view account usage.',
      exit: 1
    }
    const page = await (await launch()).firstWindow()
    await modelControl(page).click()
    await provider(page, 'Antigravity').click()
    await expect(modelMenu(page)).toHaveText(signedOut)
    await page.keyboard.press('Escape')
    await ring(page).click()
    await expect(section(page, 'Antigravity')).toHaveText(`Antigravity${signedOut}`)
  })
})

test.describe('with Antigravity', () => {
  test.use({ antigravityInstalled: true, codexInstalled: true })

  test('lists Google models with provider-specific effort and permission levels', async ({
    launch, codex
  }) => {
    codex.replies['model/list'] = () => ({
      data: [
        {
          model: 'gpt-6-pro',
          displayName: 'GPT-6 Pro',
          supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'].map((reasoningEffort) => ({
            reasoningEffort
          })),
          defaultReasoningEffort: 'high'
        }
      ],
      nextCursor: null
    })
    const page = await (await launch()).firstWindow()

    // Antigravity: Google models, Extra effort for xhigh, and Request Review / Auto / Turbo modes.
    await modelControl(page).click()
    await provider(page, 'Antigravity').click()
    await expect(modelMenu(page).getByRole('button')).toHaveText([
      'Gemini Neon', 'Gemini Helium', 'Gemini Carbon', 'Orchestrator (Neon)'
    ])
    await modelMenu(page).getByRole('button', { name: 'Gemini Neon' }).click()
    await expect(page.locator('.tab').getByRole('img')).toHaveAccessibleName('Antigravity')
    await expectOptions(page, 'Gemini Neon, High effort', 'Auto')
    await expect(listedModes(page)).toHaveText(['Request Review', 'Auto', 'Turbo'])

    await modelControl(page).click()
    await expect(effortControl(page).locator('option')).toHaveText(['Low', 'Medium', 'High', 'Extra'])
    await effortControl(page).selectOption('Extra')
    await page.keyboard.press('Escape')
    await expectOptions(page, 'Gemini Neon, Extra effort', 'Auto')

    // Switching to Gemini Carbon (no xhigh) resets effort to its default.
    await selectModel(page, 'Gemini Carbon')
    await expectOptions(page, 'Gemini Carbon, High effort', 'Auto')
    await modelControl(page).click()
    await expect(effortControl(page).locator('option')).toHaveText(['Low', 'Medium', 'High'])
    await page.keyboard.press('Escape')

    // Orchestrator has fixed effort, so no effort control is shown.
    await selectModel(page, 'Orchestrator (Neon)')
    await expectOptions(page, 'Orchestrator (Neon)', 'Auto')
    await modelControl(page).click()
    await expect(effortControl(page)).toHaveCount(0)
    await page.keyboard.press('Escape')

    // Switching from Turbo (Antigravity) to Claude resets permission mode to default.
    await modeControl(page).selectOption('Turbo')
    await expectOptions(page, 'Orchestrator (Neon)', 'Turbo')
    await selectModel(page, 'Opus 5.6', 'Claude Code')
    await expect(listedModes(page)).toHaveText(['Default', 'Ask', 'Accept edits', 'Plan', 'Auto'])
    await expectOptions(page, 'Opus 5.6, Default effort', 'Default')

    // Switching from Plan (Claude) to Antigravity resets permission mode to Antigravity's default.
    await modeControl(page).selectOption('Plan')
    await expectOptions(page, 'Opus 5.6, Default effort', 'Plan')
    await selectModel(page, 'Gemini Neon', 'Antigravity')
    await expectOptions(page, 'Gemini Neon, High effort', 'Auto')

    // ChatGPT / Codex shows Full access and Extra high for xhigh.
    await selectModel(page, 'GPT-6 Pro', 'ChatGPT')
    await expect(listedModes(page)).toHaveText([
      'Default', 'Ask', 'Accept edits', 'Plan', 'Auto', 'Full access'
    ])
    await modelControl(page).click()
    await expect(effortControl(page).locator('option')).toHaveText([
      'Low', 'Medium', 'High', 'Extra high'
    ])
    await page.keyboard.press('Escape')
  })

  test('hides Auto when Antigravity does not offer Auto mode', async ({ launch, antigravity }) => {
    antigravity.availableModes = [
      { id: 'default', name: 'Default' },
      { id: 'accept-edits', name: 'Accept edits' },
      { id: 'plan', name: 'Plan' }
    ]
    antigravity.defaultMode = 'default'
    const page = await (await launch()).firstWindow()
    await selectModel(page, 'Gemini Neon', 'Antigravity')
    await expectOptions(page, 'Gemini Neon, High effort', 'Request Review')
    await expect(listedModes(page)).toHaveText(['Request Review', 'Turbo'])
  })

  test('Antigravity defaults work in Settings and apply to new sessions', async ({
    anvil, page, antigravity, folder
  }) => {
    await settingsButton(page).click()
    await selectDefaultModel(page, 'Gemini Neon', 'Antigravity')
    await expect(setting(page, 'Effort').locator('option:checked')).toHaveText('High (from Antigravity)')
    await expect(setting(page, 'Permission mode').locator('option:checked')).toHaveText(
      'Auto (from Antigravity)'
    )
    await setting(page, 'Effort').selectOption('Extra')
    await setting(page, 'Permission mode').selectOption('Request Review')
    await page.keyboard.press('Escape')
    await expectOptions(page, 'Gemini Neon, Extra effort', 'Request Review')

    await selectFolder(anvil, page, folder)
    await sendPrompt(page, antigravity, 'Hello')
    expect(antigravity.sent('session/set_config_option')).toContainEqual(
      expect.objectContaining({ configId: 'model', value: 'gemini-4-neon' })
    )
    expect(antigravity.sent('session/set_config_option')).toContainEqual(
      expect.objectContaining({ configId: 'thought_level', value: 'xhigh' })
    )
    expect(antigravity.sent('session/set_mode')).toContainEqual(
      expect.objectContaining({ modeId: 'default' })
    )
  })

  test('streams answers, thinking, tools, and diffs', async ({
    anvil, page, antigravity, folder
  }) => {
    await begin(anvil, page, antigravity, folder)
    antigravity.update({
      sessionUpdate: 'agent_thought_chunk',
      content: { type: 'text', text: 'Checking files' }
    })
    await expect(working(page)).toContainText('Thinking')
    antigravity.chunk('First ')
    antigravity.chunk('part')
    await expect(answers(page)).toHaveText('First part')

    antigravity.update({
      sessionUpdate: 'tool_call',
      toolCallId: 't1',
      title: 'Run tests',
      kind: 'execute',
      status: 'in_progress',
      rawInput: { command: 'npm test' }
    })
    await expect(lines(page)).toHaveText('Bashnpm testrunning')
    antigravity.update({
      sessionUpdate: 'tool_call_update',
      toolCallId: 't1',
      status: 'completed',
      content: [{ type: 'content', content: { type: 'text', text: 'all green' } }]
    })
    await expect(lines(page)).toHaveText('Bashnpm testdone')
    await lines(page).click()
    await expect(page.locator('.action-box')).toHaveText('all green')

    antigravity.update({
      sessionUpdate: 'tool_call',
      toolCallId: 't2',
      title: 'Edit note.txt',
      kind: 'edit',
      status: 'completed',
      content: [
        { type: 'diff', path: join(folder, 'note.txt'), oldText: 'old\n', newText: 'new\n' }
      ]
    })
    await expect(lines(page).nth(1)).toHaveText('Editnote.txtdone')
    antigravity.end()
    await expect(working(page)).toHaveCount(0)
  })

  test('handles permission requests in Request Review and auto-approves in Turbo', async ({
    anvil, page, antigravity, folder
  }) => {
    await prepare(anvil, page, folder)
    await modeControl(page).selectOption('Request Review')
    await sendPrompt(page, antigravity, 'Hello')

    const first = antigravity.requestPermission({
      toolCallId: 'cmd-1',
      kind: 'execute',
      title: 'Run rm -rf build',
      rawInput: { command: 'rm -rf build' }
    })
    await expect(approval(page).locator('.approval-title')).toHaveText('Run this command?')
    await expect(approval(page).locator('pre')).toHaveText('rm -rf build')
    await approval(page).getByRole('button', { name: 'Allow' }).click()
    await expect.poll(() => antigravity.answers).toEqual([
      { id: first, result: { outcome: { outcome: 'selected', optionId: 'allow_once' } } }
    ])
    await expect(approval(page)).toHaveCount(0)

    const second = antigravity.requestPermission({
      toolCallId: 'edit-1',
      kind: 'edit',
      content: [
        { type: 'diff', path: join(folder, 'a.txt'), oldText: 'before\n', newText: 'after\n' }
      ]
    })
    await expect(approval(page).locator('.approval-title')).toHaveText('Edit a.txt?')
    await expect(approval(page).locator('.removed')).toHaveText(['-before'])
    await expect(approval(page).locator('.added')).toHaveText(['+after'])
    await approval(page).getByRole('button', { name: 'Deny' }).click()
    await expect.poll(() => antigravity.answers[1]).toEqual({
      id: second,
      result: { outcome: { outcome: 'selected', optionId: 'reject_once' } }
    })
    await expect(lines(page)).toHaveText('Edita.txtdenied')

    // Switch to Turbo mid-session: permission requests auto-approve with no approval card.
    await modeControl(page).selectOption('Turbo')
    await expectOptions(page, 'Gemini Neon, High effort', 'Turbo')
    const third = antigravity.requestPermission({
      toolCallId: 'cmd-2',
      kind: 'execute',
      rawInput: { command: 'echo turbo' }
    })
    await expect.poll(() => antigravity.answers[2]).toEqual({
      id: third,
      result: { outcome: { outcome: 'selected', optionId: 'allow_once' } }
    })
    await expect(approval(page)).toHaveCount(0)
    antigravity.end()
  })

  test('changes model, effort, and mode during a session, stops, and resumes after restart', async ({
    launch, antigravity, folder
  }) => {
    let anvil = await launch()
    let page = await anvil.firstWindow()
    await begin(anvil, page, antigravity, folder)
    await selectModel(page, 'Gemini Helium')
    await selectEffort(page, 'Extra')
    await modeControl(page).selectOption('Request Review')
    await expectOptions(page, 'Gemini Helium, Extra effort', 'Request Review')

    await page.getByRole('button', { name: 'Stop' }).click()
    await expect.poll(() =>
      antigravity.notifications.some(({ method }) => method === 'session/cancel')
    ).toBe(true)
    await expect(working(page)).toHaveCount(0)
    await expect(alert(page)).toHaveCount(0)

    const sessionId = antigravity.sent('session/prompt')[0].sessionId
    const pid = antigravity.sessionPid!
    await quitForShutdown(anvil)
    expect(isRunning(pid)).toBe(false)

    anvil = await launch()
    page = await anvil.firstWindow()
    await expectOptions(page, 'Gemini Helium, Extra effort', 'Request Review')
    await sendPrompt(page, antigravity, 'Again')
    expect(antigravity.sent('session/resume')).toEqual([
      { sessionId, cwd: folder, mcpServers: [] }
    ])
    antigravity.answer('Back')
    await expect(answers(page)).toHaveText('Back')
  })

  test('offers a new conversation when Antigravity cannot resume a lost session', async ({
    launch, antigravity, folder
  }) => {
    let anvil = await launch()
    let page = await anvil.firstWindow()
    await begin(anvil, page, antigravity, folder)
    antigravity.answer('Done')
    await expect(answers(page)).toHaveText('Done')
    await quitForShutdown(anvil)

    antigravity.replies['session/resume'] = () => {
      throw Object.assign(new Error('Session not found: agy-session-1'), { code: -32002 })
    }
    anvil = await launch()
    page = await anvil.firstWindow()
    await message(page).fill('Continue')
    await message(page).press('Enter')
    await expect(page.getByRole('region', { name: 'Start a new conversation?' })).toBeVisible()
    await page.getByRole('button', { name: 'Start new conversation' }).click()
    await expect.poll(() => antigravity.prompts).toContain('Continue')
    antigravity.answer('Fresh')
    await expect(answers(page).last()).toHaveText('Fresh')
  })

  test('Codex Full access sends dangerFullAccess and never approvalPolicy', async ({
    anvil, page, codex, folder
  }) => {
    await selectFolder(anvil, page, folder)
    await selectModel(page, 'GPT-6.1 Sol', 'ChatGPT')
    await modeControl(page).selectOption('Full access')
    await sendPrompt(page, codex, 'Hello')
    expect(codex.sent('thread/settings/update')).toContainEqual(
      expect.objectContaining({
        approvalPolicy: 'never',
        sandboxPolicy: { type: 'dangerFullAccess' }
      })
    )
  })
})

test.describe('usage of Antigravity', () => {
  test.use({ antigravityInstalled: true })

  test('shows Antigravity quota limits and ring percentage', async ({ launch, antigravity }) => {
    const reset = new Date()
    reset.setHours(14, 0, 0, 0)
    antigravity.usageReply = {
      stdout: JSON.stringify({
        command: {
          name: 'usage',
          data: {
            plan: 'ai_pro',
            groups: [
              {
                name: 'Gemini',
                buckets: [
                  {
                    id: 'gemini-weekly',
                    window: 'weekly',
                    remaining_fraction: 0.6,
                    reset_time: reset.toISOString()
                  },
                  {
                    id: 'gemini-5h',
                    window: '5h',
                    remaining_fraction: 0.25,
                    reset_time: reset.toISOString()
                  }
                ]
              }
            ]
          }
        }
      }),
      exit: 0
    }
    const page = await (await launch()).firstWindow()
    await selectModel(page, 'Gemini Neon', 'Antigravity')
    await expect(ring(page)).toHaveAccessibleName('Usage: 75%')
    await ring(page).click()
    await expect(section(page, 'Antigravity')).toContainText('Ai pro')
    await expect(section(page, 'Antigravity').getByRole('listitem')).toHaveText([
      '5 hours75%Resets 14:00',
      'Week40%Resets 14:00'
    ])
  })
})
