import type { Page } from '@playwright/test'
import {
  effortControl,
  expect,
  expectOptions,
  modeControl,
  modelControl,
  modelMenu,
  quitForShutdown,
  selectEffort,
  selectFolder,
  selectModel,
  sendPrompt,
  startConversation,
  startedWith,
  startNext,
  test
} from './anvil'

const listedModes = (page: Page) => modeControl(page).locator('option:not([hidden])')
const message = (page: Page) => page.getByRole('textbox', { name: 'Message' }).filter({ visible: true })

test('without a selection, Claude Code uses its own settings and Anvil shows what it reports', async ({
  anvil, page, claude, folder
}) => {
  await expectOptions(page, 'Default model, Default effort', 'Default')
  await expect(listedModes(page)).toHaveText(['Default', 'Ask', 'Accept edits', 'Plan', 'Auto'])
  await selectFolder(anvil, page, folder)
  await sendPrompt(page, claude, 'Hello')
  expect(startedWith(claude.starts[0].args)).toEqual([undefined, undefined, undefined])
  claude.begin('claude-sonnet-5-6', 'plan')
  await expectOptions(page, 'Sonnet 5.6, Default effort', 'Plan')
  await expect(listedModes(page)).toHaveText(['Ask', 'Accept edits', 'Plan'])
  expect(claude.changes).toEqual([])
})

test('the first prompt uses the options of a new session, and the text stays', async ({
  anvil, page, claude, folder
}) => {
  await selectFolder(anvil, page, folder)
  await message(page).fill('Draft')
  await selectModel(page, 'Opus 5.6')
  await selectEffort(page, 'Max')
  await modeControl(page).selectOption('Plan')
  await expectOptions(page, 'Opus 5.6, Max effort', 'Plan')
  await expect(message(page)).toHaveValue('Draft')
  await sendPrompt(page, claude, 'Hello')
  expect(startedWith(claude.starts[0].args)).toEqual(['opus', 'max', 'plan'])
})

test('changes apply during a turn and between turns', async ({ anvil, page, claude, folder }) => {
  await startConversation(anvil, page, claude, folder)
  await expectOptions(page, 'Opus 5.6, Default effort', 'Ask')
  await modelControl(page).click()
  const control = (await modelControl(page).boundingBox())!
  expect((await modelMenu(page).boundingBox())!.y).toBeLessThan(control.y)
  await page.keyboard.press('Escape')
  await selectModel(page, 'Sonnet 5.6')
  await expectOptions(page, 'Sonnet 5.6, Default effort', 'Ask')
  await selectEffort(page, 'High')
  await expectOptions(page, 'Sonnet 5.6, High effort', 'Ask')
  claude.answer('Hi')
  await expect(page.getByText('Hi', { exact: true })).toBeVisible()
  await modeControl(page).selectOption('Accept edits')
  await expectOptions(page, 'Sonnet 5.6, High effort', 'Accept edits')
  await selectModel(page, 'Default model')
  await expectOptions(page, 'Default model, High effort', 'Accept edits')
  expect(claude.changes).toEqual([
    { model: 'sonnet' }, { effortLevel: 'high' }, { mode: 'acceptEdits' }, { model: undefined }
  ])
  expect(claude.promptsBeforeStop).toEqual([])
  expect(claude.starts).toHaveLength(1)
})

test('shows a mode and a model that Claude Code changes itself', async ({
  anvil, page, claude, folder
}) => {
  await selectModel(page, 'Opus 5.6')
  await modeControl(page).selectOption('Plan')
  await selectFolder(anvil, page, folder)
  await sendPrompt(page, claude, 'Hello')
  claude.begin('claude-opus-5-6', 'plan')
  await expectOptions(page, 'Opus 5.6, Default effort', 'Plan')
  claude.changeMode('acceptEdits')
  await expectOptions(page, 'Opus 5.6, Default effort', 'Accept edits')
  claude.changeMode('dontAsk')
  await expectOptions(page, 'Opus 5.6, Default effort', 'dontAsk')
  await expect(listedModes(page)).toHaveText(['Ask', 'Accept edits', 'Plan', 'Auto'])
  claude.answer('Hi')
  await sendPrompt(page, claude, '/model sonnet')
  claude.begin('claude-sonnet-5-6')
  await expectOptions(page, 'Sonnet 5.6, Default effort', 'Ask')
  claude.begin('claude-other-1')
  await expectOptions(page, 'claude-other-1, Default effort', 'Ask')
})

test('a refused change keeps the value and shows the reason', async ({
  anvil, page, claude, folder
}) => {
  await startConversation(anvil, page, claude, folder)
  await expectOptions(page, 'Opus 5.6, Default effort', 'Ask')
  claude.refusal = 'Auto mode is disabled by your organization'
  await modeControl(page).selectOption('Auto')
  await expect(page.getByRole('alert')).toHaveText(claude.refusal)
  await expectOptions(page, 'Opus 5.6, Default effort', 'Ask')
})

test('each session keeps its own options after a restart', async ({
  launch, claude, claudes, folder
}) => {
  let anvil = await launch()
  let page = await anvil.firstWindow()
  await startConversation(anvil, page, claude, folder)
  await selectModel(page, 'Sonnet 5.6')
  await selectEffort(page, 'High')
  await modeControl(page).selectOption('Plan')
  await expectOptions(page, 'Sonnet 5.6, High effort', 'Plan')
  await startNext(page, claudes, 'Second')
  await expectOptions(page, 'Opus 5.6, Default effort', 'Ask')
  await page.keyboard.press('Meta+t')
  await expectOptions(page, 'Default model, Default effort', 'Default')
  await quitForShutdown(anvil)

  anvil = await launch()
  page = await anvil.firstWindow()
  await expectOptions(page, 'Default model, Default effort', 'Default')
  await page.keyboard.press('Meta+2')
  await expectOptions(page, 'Opus 5.6, Default effort', 'Ask')
  await sendPrompt(page, claudes[1], 'Again')
  expect(startedWith(claudes[1].starts[1].args)).toEqual([undefined, undefined, undefined])
  await page.keyboard.press('Meta+1')
  await expectOptions(page, 'Sonnet 5.6, High effort', 'Plan')
  claudes.push(claude)
  await sendPrompt(page, claude, 'Again')
  expect(startedWith(claude.starts[1].args)).toEqual(['sonnet', 'high', 'plan'])
  claude.failToContinue('No conversation found with session ID: conversation-1')
  await page.getByRole('button', { name: 'Start new conversation' }).click()
  await expect.poll(() => claude.starts.length).toBe(3)
  expect(startedWith(claude.starts[2].args)).toEqual(['sonnet', 'high', 'plan'])
})

test.describe('without the models', () => {
  test.use({ models: null })

  test('the menu has only the default model, and a prompt works', async ({
    anvil, page, claude, folder
  }) => {
    await modelControl(page).click()
    await expect(modelMenu(page).getByRole('button')).toHaveText(['Default model'])
    await page.keyboard.press('Escape')
    await startConversation(anvil, page, claude, folder)
    await expectOptions(page, 'claude-opus-5-6, Default effort', 'Ask')
  })
})

test.describe('settings that Claude Code reports', () => {
  test.use({
    claudeSettings: {
      model: 'claude-opus-5-6',
      efforts: { 'claude-opus-5-6': 'medium', 'claude-sonnet-5-6': 'high' }
    }
  })

  test('show in place of "Default", and Claude Code still uses its own settings', async ({
    anvil, page, claude, folder
  }) => {
    await expectOptions(page, 'Opus 5.6, Medium effort', 'Ask')
    await expect(listedModes(page)).toHaveText(['Ask', 'Accept edits', 'Plan', 'Auto'])
    await modelControl(page).click()
    await expect(modelMenu(page).getByRole('button')).toHaveText(['Opus 5.6', 'Sonnet 5.6', 'Haiku 5.5'])
    await expect(modelMenu(page).getByRole('button', { pressed: true })).toHaveText('Opus 5.6')
    await expect(effortControl(page).locator('option')).toHaveText(['Low', 'Medium', 'High', 'Max'])
    await page.keyboard.press('Escape')
    await selectFolder(anvil, page, folder)
    await sendPrompt(page, claude, 'Hello')
    expect(startedWith(claude.starts[0].args)).toEqual([undefined, undefined, undefined])
    claude.begin()
    await expectOptions(page, 'Opus 5.6, Medium effort', 'Ask')
  })
})
