import type { ElectronApplication, Page } from '@playwright/test'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import {
  clickMenuItem,
  defaultModel,
  expect,
  expectOptions,
  modeControl,
  selectDefaultModel,
  selectModel,
  startConversation,
  startedWith,
  startIn,
  test
} from './anvil'

const settings = (page: Page) => page.getByRole('dialog', { name: 'Settings' })
const setting = (page: Page, name: string) => settings(page).getByRole('combobox', { name })
const settingsButton = (page: Page) => page.getByRole('button', { name: 'Settings', exact: true })
const message = (page: Page) =>
  page.getByRole('textbox', { name: 'Message' }).filter({ visible: true })
const tabs = (page: Page) => page.locator('.tab-title')

async function openSettings(page: Page) {
  await settingsButton(page).click()
  await expect(defaultModel(page)).toBeFocused()
}

async function closeSettings(page: Page) {
  await page.keyboard.press('Escape')
  await expect(settings(page)).toHaveCount(0)
}

async function setDefaults(page: Page, values: Record<string, string>) {
  await openSettings(page)
  for (const [name, value] of Object.entries(values)) {
    if (name === 'Model') {
      await selectDefaultModel(page, value)
      continue
    }
    await setting(page, name).selectOption(value)
    await expect(setting(page, name).locator('option:checked')).toHaveText(value)
  }
  await closeSettings(page)
}

async function expectDefaults(page: Page, model: string, effort: string, mode: string) {
  await openSettings(page)
  await expect(defaultModel(page)).toHaveAccessibleName(`Model: ${model}`)
  await expect(setting(page, 'Effort').locator('option:checked')).toHaveText(effort)
  await expect(setting(page, 'Permission mode').locator('option:checked')).toHaveText(mode)
  await closeSettings(page)
}

test.describe('open and close', () => {
  test.beforeEach(async ({ page }) => {
    await expect(message(page)).toBeVisible()
    await message(page).fill('Unsent')
  })

  for (const [way, close] of [
    ['Command-comma', (page: Page) => page.keyboard.press('Meta+,')],
    ['Escape', (page: Page) => page.keyboard.press('Escape')],
    ['the menu item', (_: Page, anvil: ElectronApplication) => clickMenuItem(anvil)],
    ['a click outside', (page: Page) => page.mouse.click(5, 5)]
  ] as const) {
    test(`${way} closes Settings and keeps the text of the prompt box`, async ({ anvil, page }) => {
      await openSettings(page)
      await close(page, anvil)
      await expect(settings(page)).toHaveCount(0)
      await expect(message(page)).toBeFocused()
      await page.keyboard.press('End')
      await page.keyboard.type(' text')
      await expect(message(page)).toHaveValue('Unsent text')
    })
  }
})

test('new sessions in each workspace start with the defaults, and Claude Code uses them', async ({
  anvil, page, claude, claudes, folder
}) => {
  await setDefaults(page, { Model: 'Opus 5.6', Effort: 'Max', 'Permission mode': 'Plan' })
  await expectOptions(page, 'Opus 5.6, Max effort', 'Plan')
  await startConversation(anvil, page, claude, folder)
  const second = await startIn(anvil, page, claudes, join(folder, 'other'), 'Second')
  for (const { starts } of [claude, second]) {
    expect(startedWith(starts[0].args)).toEqual(['opus', 'max', 'plan'])
  }
  await page.keyboard.press('Meta+t')
  await expectOptions(page, 'Opus 5.6, Max effort', 'Plan')
})

test('a changed default shows immediately in a session without a prompt of each workspace, and not in a chat', async ({
  anvil, page, claude, claudes, folder
}) => {
  await startConversation(anvil, page, claude, folder)
  await page.keyboard.press('Meta+t')
  await expect(tabs(page)).toHaveText(['Hello', 'New session'])
  await startIn(anvil, page, claudes, join(folder, 'other'), 'Second')
  await page.keyboard.press('Meta+t')
  await expect(tabs(page)).toHaveText(['Second', 'New session'])
  await openSettings(page)
  await selectDefaultModel(page, 'Sonnet 5.6')
  await setting(page, 'Permission mode').selectOption('Plan')
  await expectOptions(page, 'Sonnet 5.6, Default effort', 'Plan')
  await closeSettings(page)
  await page.keyboard.press('Meta+1')
  await expectOptions(page, 'Opus 5.6, Default effort', 'Ask')
  await page.locator('.sidebar-name').filter({ hasText: 'New session' }).first().click()
  await expect(tabs(page)).toHaveText(['Hello', 'New session'])
  await expectOptions(page, 'Sonnet 5.6, Default effort', 'Plan')
  await page.keyboard.press('Meta+1')
  await expectOptions(page, 'Opus 5.6, Default effort', 'Ask')
  expect(claude.changes).toEqual([])
})

test('an option that the user changed in a session keeps its value, also after a restart', async ({
  launch
}) => {
  let anvil = await launch()
  let page = await anvil.firstWindow()
  await setDefaults(page, { Model: 'Sonnet 5.6', 'Permission mode': 'Plan' })
  await selectModel(page, 'Opus 5.6')
  await modeControl(page).selectOption('Default')
  await expectOptions(page, 'Opus 5.6, Default effort', 'Default')
  await expectDefaults(page, 'Sonnet 5.6', 'Default', 'Plan')
  await setDefaults(page, { Model: 'Haiku 5.5', 'Permission mode': 'Accept edits' })
  await expectOptions(page, 'Opus 5.6, Default effort', 'Default')
  await anvil.close()

  anvil = await launch()
  page = await anvil.firstWindow()
  await expectOptions(page, 'Opus 5.6, Default effort', 'Default')
  await setDefaults(page, { Model: 'Sonnet 5.6', Effort: 'High', 'Permission mode': 'Plan' })
  await expectOptions(page, 'Opus 5.6, High effort', 'Default')
})

test('the defaults are the same after a restart', async ({ launch }) => {
  let anvil = await launch()
  await setDefaults(await anvil.firstWindow(), {
    Model: 'Sonnet 5.6', Effort: 'High', 'Permission mode': 'Accept edits'
  })
  await anvil.close()

  anvil = await launch()
  const page = await anvil.firstWindow()
  await expectDefaults(page, 'Sonnet 5.6', 'High', 'Accept edits')
  await page.getByRole('button', { name: 'Close New session' }).first().click()
  await expectOptions(page, 'Sonnet 5.6, High effort', 'Accept edits')
})

test('a default that Anvil cannot save shows the notice and applies until Anvil quits', async ({
  page, dataFolder
}) => {
  await expect(message(page)).toBeVisible()
  const other = new DatabaseSync(join(dataFolder, 'anvil-dev.db'))
  try {
    other.exec("CREATE TRIGGER fail BEFORE INSERT ON setting BEGIN SELECT RAISE(ABORT, 'Disk full'); END")
    await setDefaults(page, { Model: 'Sonnet 5.6' })
    await expect(page.locator('.save-error')).toContainText('Anvil cannot save your chats: Disk full')
    await expectOptions(page, 'Sonnet 5.6, Default effort', 'Default')
  } finally {
    other.close()
  }
})

