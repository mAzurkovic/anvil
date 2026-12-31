import type { ElectronApplication, Page } from '@playwright/test'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import {
  clickMenuItem,
  defaultModel,
  expect,
  expectOptions,
  modeControl,
  modelMenu,
  quitForShutdown,
  selectDefaultModel,
  selectEffort,
  selectFolder,
  selectModel,
  sendPrompt,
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

  test('the last row of the sidebar opens Settings, also with a double click', async ({ page }) => {
    await expect(page.locator('.sidebar > :last-child button').first()).toHaveText('Settings')
    const inbox = (await page.locator('.inbox').boundingBox())!
    expect((await settingsButton(page).boundingBox())!.y).toBeGreaterThan(inbox.y + inbox.height)
    await settingsButton(page).dblclick()
    await expect(defaultModel(page)).toBeFocused()
  })

  test('Command-comma opens Settings when the sidebar is hidden', async ({ page }) => {
    await page.getByRole('button', { name: 'Hide sidebar' }).click()
    await page.keyboard.press('Meta+,')
    await expect(defaultModel(page)).toBeFocused()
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

  test('a double click outside, above "Hide sidebar", only closes Settings', async ({ page }) => {
    const box = (await page.getByRole('button', { name: 'Hide sidebar' }).boundingBox())!
    await openSettings(page)
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
    await expect(settings(page)).toHaveCount(0)
    await page.waitForTimeout(300)
    await expect(settingsButton(page)).toBeVisible()
  })

  test('a click between the parts of Settings does not close it', async ({ page }) => {
    await openSettings(page)
    await settings(page).getByText('Defaults for new sessions').click()
    await settings(page).locator('.settings').click({ position: { x: 5, y: 40 } })
    await expect(settings(page)).toBeVisible()
  })

  test('the menu item shows its shortcut and opens Settings', async ({ anvil, page }) => {
    const accelerator = await anvil.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()!.items[0].submenu!.items
        .find(({ label }) => label === 'Settings...')!.accelerator
    )
    expect(accelerator).toBe('CommandOrControl+,')
    await clickMenuItem(anvil)
    await expect(defaultModel(page)).toBeFocused()
  })

  test('the menu item shows a minimized window with Settings open', async ({ anvil, page }) => {
    await anvil.evaluate(({ app, BrowserWindow }) => {
      const [window] = BrowserWindow.getAllWindows()
      const shown: string[] = []
      Object.assign(globalThis, { shown })
      window.isMinimized = () => true
      window.restore = () => void shown.push('restore')
      window.show = () => void shown.push('show')
      app.show = () => {}
      app.focus = () => {}
    })
    for (let click = 0; click < 2; click++) {
      await clickMenuItem(anvil)
      await expect(settings(page)).toBeVisible()
    }
    await page.waitForTimeout(300)
    await expect(settings(page)).toBeVisible()
    expect(await anvil.evaluate(() => (globalThis as unknown as { shown: string[] }).shown)).toEqual([
      'restore', 'show', 'restore', 'show'
    ])
  })

  test('the other shortcuts do nothing while Settings is open', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    await page.keyboard.press('Meta+t')
    await expect(tabs(page)).toHaveText(['Hello', 'New session'])
    await openSettings(page)
    for (const key of ['k', 't', 'w', '1']) await page.keyboard.press(`Meta+${key}`)
    await page.waitForTimeout(300)
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await expect(settings(page)).toBeVisible()
    await expect(tabs(page)).toHaveText(['Hello', 'New session'])
    await expect(page.locator('.tab-name[aria-current="true"]')).toHaveText('New session')
  })

  test('Command-comma and the menu item do nothing while search is open', async ({ anvil, page }) => {
    await page.keyboard.press('Meta+k')
    const search = page.getByRole('dialog', { name: 'Search' })
    await expect(search).toBeVisible()
    await page.keyboard.press('Meta+,')
    await clickMenuItem(anvil)
    await page.waitForTimeout(300)
    await expect(search).toBeVisible()
    await expect(settings(page)).toHaveCount(0)
  })
})

test('each default starts as "Default", with the names of a new session', async ({ page }) => {
  await expectDefaults(page, 'Default', 'Default', 'Default')
  await openSettings(page)
  const options = (name: string) => setting(page, name).locator('option:not([hidden])')
  await defaultModel(page).click()
  await expect(modelMenu(page).getByRole('button')).toHaveText([
    'Default', 'Opus 5.6', 'Sonnet 5.6', 'Haiku 5.5'
  ])
  await page.keyboard.press('Escape')
  await expect(options('Effort')).toHaveText(['Default', 'Low', 'Medium', 'High', 'Max'])
  await expect(options('Permission mode')).toHaveText([
    'Default', 'Ask', 'Accept edits', 'Plan', 'Auto'
  ])
  await selectDefaultModel(page, 'Sonnet 5.6')
  await expect(options('Effort')).toHaveText(['Default', 'Low', 'Medium', 'High'])
  await expect(options('Permission mode')).toHaveText(['Default', 'Ask', 'Accept edits', 'Plan'])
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

test('after a return to "Default", Claude Code uses its own settings', async ({
  anvil, page, claude, folder
}) => {
  await setDefaults(page, { Model: 'Opus 5.6', Effort: 'Max', 'Permission mode': 'Plan' })
  await setDefaults(page, { Model: 'Default', Effort: 'Default', 'Permission mode': 'Default' })
  await expectOptions(page, 'Default model, Default effort', 'Default')
  await startConversation(anvil, page, claude, folder)
  expect(startedWith(claude.starts[0].args)).toEqual([undefined, undefined, undefined])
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

test('a default effort goes back to "Default" if the new default model does not have it', async ({ page }) => {
  await setDefaults(page, { Model: 'Opus 5.6', Effort: 'High' })
  await setDefaults(page, { Model: 'Sonnet 5.6' })
  await expectDefaults(page, 'Sonnet 5.6', 'High', 'Default')
  await setDefaults(page, { Model: 'Opus 5.6', Effort: 'Max' })
  await setDefaults(page, { Model: 'Sonnet 5.6' })
  await expectDefaults(page, 'Sonnet 5.6', 'Default', 'Default')
  await openSettings(page)
  await selectDefaultModel(page, 'Haiku 5.5')
  await expect(setting(page, 'Effort')).toHaveCount(0)
})

test('a session has the default effort only while its model has it', async ({ page }) => {
  await setDefaults(page, { Model: 'Opus 5.6', Effort: 'Max' })
  await selectModel(page, 'Sonnet 5.6')
  await expectOptions(page, 'Sonnet 5.6, Default effort', 'Default')
  await expectDefaults(page, 'Opus 5.6', 'Max', 'Default')
  await setDefaults(page, { Effort: 'High' })
  await expectOptions(page, 'Sonnet 5.6, High effort', 'Default')
  await selectEffort(page, 'Low')
  await setDefaults(page, { Effort: 'Medium' })
  await expectOptions(page, 'Sonnet 5.6, Low effort', 'Default')
})

test('a session keeps its own effort while the default model does not have it', async ({
  anvil, page, claude, folder
}) => {
  await setDefaults(page, { Model: 'Opus 5.6' })
  await selectEffort(page, 'Max')
  await expectOptions(page, 'Opus 5.6, Max effort', 'Default')
  await setDefaults(page, { Model: 'Haiku 5.5' })
  await expectOptions(page, 'Haiku 5.5', 'Default')
  await setDefaults(page, { Model: 'Opus 5.6' })
  await expectOptions(page, 'Opus 5.6, Max effort', 'Default')
  await setDefaults(page, { Model: 'Sonnet 5.6' })
  await expectOptions(page, 'Sonnet 5.6, Default effort', 'Default')
  await startConversation(anvil, page, claude, folder)
  expect(startedWith(claude.starts[0].args)).toEqual(['sonnet', undefined, undefined])
})

test('a saved default effort that the default model does not have stays after a restart', async ({
  launch, claude, dataFolder, folder
}) => {
  const file = join(dataFolder, 'anvil-dev.db')
  let anvil = await launch()
  await expect(message(await anvil.firstWindow())).toBeVisible()
  await anvil.close()
  const before = new DatabaseSync(file)
  before.exec("INSERT OR REPLACE INTO setting VALUES ('effort', 'xhigh')")
  before.close()

  anvil = await launch()
  const page = await anvil.firstWindow()
  await openSettings(page)
  await defaultModel(page).click()
  await expect(modelMenu(page).getByRole('button')).toHaveCount(4)
  await page.keyboard.press('Escape')
  await expect(setting(page, 'Effort').locator('option:checked')).toHaveText('Xhigh')
  await closeSettings(page)
  await expectOptions(page, 'Default model, Default effort', 'Default')
  await startConversation(anvil, page, claude, folder)
  expect(startedWith(claude.starts[0].args)).toEqual([undefined, undefined, undefined])
  await quitForShutdown(anvil)
  const after = new DatabaseSync(file)
  expect(after.prepare("SELECT value FROM setting WHERE key = 'effort'").get()!.value).toBe('xhigh')
  after.close()
})

test('a new conversation in a session that cannot continue keeps the options of the session', async ({
  launch, claude, folder
}) => {
  let anvil = await launch()
  let page = await anvil.firstWindow()
  await setDefaults(page, { Model: 'Sonnet 5.6' })
  await startConversation(anvil, page, claude, folder)
  await setDefaults(page, { Model: 'Haiku 5.5', 'Permission mode': 'Plan' })
  await quitForShutdown(anvil)

  anvil = await launch()
  page = await anvil.firstWindow()
  await sendPrompt(page, claude, 'Again')
  claude.failToContinue('No conversation found with session ID: conversation-1')
  await page.getByRole('button', { name: 'Start new conversation' }).click()
  await expect.poll(() => claude.starts.length).toBe(3)
  expect(startedWith(claude.starts[2].args)).toEqual(startedWith(claude.starts[1].args))
  expect(startedWith(claude.starts[2].args)[2]).toBeUndefined()
})

test('after the update, the defaults are "Default" and a session without a prompt keeps its options', async ({
  launch, dataFolder
}) => {
  let anvil = await launch()
  let page = await anvil.firstWindow()
  await selectModel(page, 'Opus 5.6')
  await expectOptions(page, 'Opus 5.6, Default effort', 'Default')
  await anvil.close()
  const database = new DatabaseSync(join(dataFolder, 'anvil-dev.db'))
  database.exec('DROP TABLE setting; ALTER TABLE session DROP COLUMN chosen')
  database.close()

  anvil = await launch()
  page = await anvil.firstWindow()
  await expectDefaults(page, 'Default', 'Default', 'Default')
  await setDefaults(page, { Model: 'Sonnet 5.6', 'Permission mode': 'Plan' })
  await expectOptions(page, 'Opus 5.6, Default effort', 'Plan')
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

const unlisted: [string, object[] | null][] = [
  ['because it lists no models', null],
  ['because it does not offer it now', [{ value: 'haiku', displayName: 'Haiku 5.5' }]]
]

test.describe('when Claude Code does not list the default model', () => {
  for (const [reason, models] of unlisted) {
    test.describe(reason, () => {
      test.use({ models: models && [models, { option: true }] })

      test('Settings shows it, and Claude Code gets it', async ({
        launch, claude, dataFolder, folder
      }) => {
        let anvil = await launch()
        await expect(message(await anvil.firstWindow())).toBeVisible()
        await anvil.close()
        const database = new DatabaseSync(join(dataFolder, 'anvil-dev.db'))
        database.exec("INSERT OR REPLACE INTO setting VALUES ('model', 'opus'), ('effort', 'max')")
        database.exec('DELETE FROM workspace; DELETE FROM session')
        database.close()

        anvil = await launch()
        const page = await anvil.firstWindow()
        await openSettings(page)
        await defaultModel(page).click()
        await expect(modelMenu(page).getByRole('button')).toHaveText(
          ['Default', ...(models ? ['Haiku 5.5'] : [])]
        )
        await page.keyboard.press('Escape')
        await closeSettings(page)
        await expectDefaults(page, 'opus', 'Max', 'Default')
        await selectFolder(anvil, page, folder)
        await sendPrompt(page, claude, 'Hello')
        expect(startedWith(claude.starts[0].args)).toEqual(['opus', 'max', undefined])
        claude.begin()
        claude.fail('The model opus is not available')
        await expect(page.getByRole('alert')).toHaveText('The model opus is not available')
      })
    })
  }
})
