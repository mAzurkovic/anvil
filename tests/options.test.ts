import type { Page } from '@playwright/test'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { expect, offeredModels, selectFolder, sendPrompt, startConversation, startNext, test } from './anvil'

const visible = { visible: true }
const modeControl = (page: Page) =>
  page.getByRole('combobox', { name: 'Permission mode' }).filter(visible)
const modelControl = (page: Page) =>
  page.getByRole('button', { name: /^Model and effort: / }).filter(visible)
const modelMenu = (page: Page) => page.getByRole('group', { name: 'Model' })
const effortControl = (page: Page) => page.getByRole('combobox', { name: 'Effort' })
const message = (page: Page) => page.getByRole('textbox', { name: 'Message' }).filter(visible)

async function selectModel(page: Page, name: string) {
  await modelControl(page).click()
  await modelMenu(page).getByRole('button', { name }).click()
}

async function selectEffort(page: Page, name: string) {
  await modelControl(page).click()
  await effortControl(page).selectOption(name)
  await page.keyboard.press('Escape')
  await expect(modelMenu(page)).toHaveCount(0)
}

async function expectOptions(page: Page, modelAndEffort: string, mode: string) {
  await expect(modelControl(page)).toHaveAccessibleName(`Model and effort: ${modelAndEffort}`)
  await expect(modeControl(page).locator('option:checked')).toHaveText(mode)
}

const listedModes = (page: Page) => modeControl(page).locator('option:not([hidden])')

function argument(args: string[], name: string) {
  return args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1) ??
    (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
}

function startedWith(args: string[]) {
  return ['--model', '--effort', '--permission-mode'].map((name) => argument(args, name))
}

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

test('the keyboard operates the menu, and Escape or a click outside closes it', async ({ page }) => {
  await modelControl(page).focus()
  await page.keyboard.press('Enter')
  await expect(modelMenu(page).getByRole('button')).toHaveText([
    'Default model', 'Opus 5.6', 'Sonnet 5.6', 'Haiku 5.5'
  ])
  const control = (await modelControl(page).boundingBox())!
  expect((await modelMenu(page).boundingBox())!.y).toBeGreaterThan(control.y)
  await page.keyboard.press('Escape')
  await expect(modelMenu(page)).toHaveCount(0)
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expectOptions(page, 'Opus 5.6, Default effort', 'Default')
  await modelControl(page).click()
  await expect(
    modelMenu(page).getByRole('button', { name: 'Opus 5.6', pressed: true })
  ).toBeVisible()
  await page.getByRole('heading', { name: 'What should we work on?' }).click()
  await expect(modelMenu(page)).toHaveCount(0)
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

test('the effort stays if the new model has it, and goes back to default if not', async ({
  anvil, page, claude, folder
}) => {
  await selectEffort(page, 'High')
  await selectModel(page, 'Sonnet 5.6')
  await expectOptions(page, 'Sonnet 5.6, High effort', 'Default')
  await selectModel(page, 'Opus 5.6')
  await selectEffort(page, 'Max')
  await selectModel(page, 'Sonnet 5.6')
  await expectOptions(page, 'Sonnet 5.6, Default effort', 'Default')
  await selectEffort(page, 'Low')
  await startConversation(anvil, page, claude, folder)
  claude.begin('claude-sonnet-5-6')
  await selectModel(page, 'Haiku 5.5')
  await expectOptions(page, 'Haiku 5.5', 'Ask')
  await expect.poll(() => claude.changes).toEqual([{ model: 'haiku' }, { effortLevel: null }])
  await modelControl(page).click()
  await expect(modelMenu(page)).toBeVisible()
  await expect(effortControl(page)).toHaveCount(0)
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
  await anvil.close()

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

test('a model typed in the chat after a selection stays after a restart', async ({
  launch, claude, folder
}) => {
  let anvil = await launch()
  let page = await anvil.firstWindow()
  await startConversation(anvil, page, claude, folder)
  await selectModel(page, 'Sonnet 5.6')
  await expectOptions(page, 'Sonnet 5.6, Default effort', 'Ask')
  claude.answer('Hi')
  await sendPrompt(page, claude, '/model opus')
  claude.begin('claude-opus-5-6')
  await expectOptions(page, 'Opus 5.6, Default effort', 'Ask')
  await anvil.close()

  anvil = await launch()
  page = await anvil.firstWindow()
  await expectOptions(page, 'Opus 5.6, Default effort', 'Ask')
  await sendPrompt(page, claude, 'Again')
  expect(startedWith(claude.starts[1].args)).toEqual(['opus', undefined, undefined])
})

test('a session saved before the options shows default until the next prompt', async ({
  launch, claude, folder, dataFolder
}) => {
  let anvil = await launch()
  await startConversation(anvil, await anvil.firstWindow(), claude, folder)
  await anvil.close()
  const database = new DatabaseSync(join(dataFolder, 'anvil-dev.db'))
  for (const column of ['model', 'effort', 'mode', 'reportedModel', 'reportedMode']) {
    database.exec(`ALTER TABLE session DROP COLUMN ${column}`)
  }
  database.close()

  anvil = await launch()
  const page = await anvil.firstWindow()
  await expectOptions(page, 'Default model, Default effort', 'Default')
  await expect(listedModes(page)).toHaveText(['Ask', 'Accept edits', 'Plan', 'Auto'])
  await sendPrompt(page, claude, 'Again')
  claude.begin()
  await expectOptions(page, 'Opus 5.6, Default effort', 'Ask')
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

test.describe('when the models have no separate row for the default model', () => {
  test.use({ models: [[offeredModels[0]], { option: true }] })

  test('shows the name that Claude Code reports, with the effort levels', async ({
    anvil, page, claude, folder
  }) => {
    await startConversation(anvil, page, claude, folder)
    await expectOptions(page, 'claude-opus-5-6, Default effort', 'Ask')
    await modelControl(page).click()
    await expect(effortControl(page).locator('option')).toHaveText([
      'Default', 'Low', 'Medium', 'High', 'Max'
    ])
  })
})
