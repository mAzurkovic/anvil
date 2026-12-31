import type { ElectronApplication, Page } from '@playwright/test'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { clickMenuItem, expect, startConversation, test } from './anvil'

const settings = (page: Page) => page.getByRole('dialog', { name: 'Settings' })
const section = (page: Page, name: string) => settings(page).getByRole('button', { name, exact: true })
const themeSelect = (page: Page) => settings(page).getByRole('combobox', { name: 'Theme' })
const nativeScheme = (anvil: ElectronApplication) =>
  anvil.evaluate(({ nativeTheme }) => nativeTheme.themeSource)

async function openAppearance(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await section(page, 'Appearance').click()
}

async function selectTheme(page: Page, name: string) {
  await openAppearance(page)
  await themeSelect(page).selectOption(name)
  await expect(themeSelect(page).locator('option:checked')).toHaveText(name)
  await page.keyboard.press('Escape')
  await expect(settings(page)).toHaveCount(0)
}

const expectPage = (page: Page, color: string) =>
  expect(page.locator('body')).toHaveCSS('background-color', color)

const lightPage = 'rgb(253, 253, 253)'
const darkPage = 'rgb(25, 25, 25)'
const nordPage = 'rgb(46, 52, 64)'

test('the theme is System at first, and follows macOS while Anvil is open', async ({ anvil, page }) => {
  await openAppearance(page)
  await expect(themeSelect(page).locator('option')).toHaveText([
    'System', 'Light', 'Dark', 'Solarized Light', 'Solarized Dark', 'Nord', 'Dracula'
  ])
  await expect(themeSelect(page)).toHaveValue('system')
  expect(await nativeScheme(anvil)).toBe('system')
  await expectPage(page, lightPage)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectPage(page, darkPage)
  await page.emulateMedia({ colorScheme: 'light' })
  await expectPage(page, lightPage)
})

const looks = [
  ['Light', 'light', lightPage, 'rgb(248, 249, 249)', 'rgb(43, 46, 52)', 'rgb(37, 99, 235)', 'rgb(255, 255, 255)'],
  ['Dark', 'dark', darkPage, 'rgb(31, 34, 35)', 'rgb(239, 239, 239)', 'rgb(239, 239, 239)', 'rgb(25, 25, 25)'],
  ['Solarized Light', 'light', 'rgb(253, 246, 227)', 'rgb(238, 232, 213)', 'rgb(101, 123, 131)', 'rgb(38, 139, 210)', 'rgb(253, 246, 227)'],
  ['Solarized Dark', 'dark', 'rgb(0, 43, 54)', 'rgb(7, 54, 66)', 'rgb(131, 148, 150)', 'rgb(38, 139, 210)', 'rgb(253, 246, 227)'],
  ['Nord', 'dark', nordPage, 'rgb(59, 66, 82)', 'rgb(216, 222, 233)', 'rgb(136, 192, 208)', 'rgb(46, 52, 64)'],
  ['Dracula', 'dark', 'rgb(40, 42, 54)', 'rgb(33, 34, 44)', 'rgb(248, 248, 242)', 'rgb(189, 147, 249)', 'rgb(40, 42, 54)']
]

for (const [name, scheme, chat, sidebar, text, button, onButton] of looks) {
  test(`${name} colors the window immediately, and does not follow macOS`, async ({
    anvil, page, claude, folder
  }) => {
    await startConversation(anvil, page, claude, folder)
    claude.askToRun('a', 'Bash', { command: 'ls' })
    const allow = page.getByRole('button', { name: 'Allow' })
    await expect(allow).toBeVisible()
    const workspaceColor = page.locator('.sidebar .color').first()
    const color = await workspaceColor.evaluate((element) => getComputedStyle(element).backgroundColor)
    await openAppearance(page)
    await themeSelect(page).selectOption(name)
    for (const system of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: system })
      await expectPage(page, chat)
      await expect(page.locator('body')).toHaveCSS('color', text)
      await expect(page.locator('html')).toHaveCSS('color-scheme', scheme)
      await expect(page.locator('.sidebar')).toHaveCSS('background-color', sidebar)
      await expect(allow).toHaveCSS('background-color', button)
      await expect(allow).toHaveCSS('color', onButton)
      await expect(workspaceColor).toHaveCSS('background-color', color)
    }
    await expect(settings(page)).toBeVisible()
    expect(await nativeScheme(anvil)).toBe(scheme)
  })
}

test('code has the colors of the theme, with added lines green and removed lines red', async ({
  anvil, page, claude, folder
}) => {
  await startConversation(anvil, page, claude, folder)
  claude.answer('```js\nconst a = 1\n```\n\n```diff\n+new\n-old\n```')
  await selectTheme(page, 'Dracula')
  await expect(page.locator('.hljs-keyword').first()).toHaveCSS('color', 'rgb(255, 121, 198)')
  await expect(page.locator('.hljs-addition')).toHaveCSS('color', 'rgb(80, 250, 123)')
  await expect(page.locator('.hljs-deletion')).toHaveCSS('color', 'rgb(255, 85, 85)')
})

test('the theme is the same after a restart, also for the parts that macOS draws', async ({ launch }) => {
  let anvil = await launch()
  await selectTheme(await anvil.firstWindow(), 'Nord')
  await anvil.close()

  anvil = await launch()
  const page = await anvil.firstWindow()
  await expectPage(page, nordPage)
  expect(await nativeScheme(anvil)).toBe('dark')
  await openAppearance(page)
  await expect(themeSelect(page)).toHaveValue('nord')
})

test('the page has the selected theme before the app process sends its state', async ({ anvil, page }) => {
  await selectTheme(page, 'Nord')
  await anvil.evaluate(({ BrowserWindow, ipcMain }) => {
    ipcMain.removeHandler('state')
    ipcMain.handle('state', () => new Promise(() => {}))
    BrowserWindow.getAllWindows()[0].webContents.send = () => {}
  })
  await page.reload()
  await page.getByRole('status').waitFor({ state: 'attached' })
  await expectPage(page, nordPage)
})

test('a saved theme that Anvil does not know becomes System', async ({ launch, dataFolder }) => {
  let anvil = await launch()
  await selectTheme(await anvil.firstWindow(), 'Nord')
  await anvil.close()
  const database = new DatabaseSync(join(dataFolder, 'anvil-dev.db'))
  database.exec("UPDATE setting SET value = 'unknown' WHERE key = 'theme'")
  database.close()

  anvil = await launch()
  const page = await anvil.firstWindow()
  await openAppearance(page)
  await expect(themeSelect(page)).toHaveValue('system')
  await expectPage(page, lightPage)
})

test('a theme that Anvil cannot save shows the notice and applies until Anvil quits', async ({
  page, dataFolder
}) => {
  await expect(page.getByRole('heading')).toBeVisible()
  const other = new DatabaseSync(join(dataFolder, 'anvil-dev.db'))
  try {
    other.exec("CREATE TRIGGER fail BEFORE INSERT ON setting BEGIN SELECT RAISE(ABORT, 'Disk full'); END")
    await selectTheme(page, 'Nord')
    await expect(page.locator('.save-error')).toContainText('Anvil cannot save your chats: Disk full')
    await expectPage(page, nordPage)
  } finally {
    other.close()
  }
})

test('the keyboard selects a section and a theme, and Settings opens on General each time', async ({
  anvil, page
}) => {
  await expect(page.getByRole('heading')).toBeVisible()
  await clickMenuItem(anvil)
  await expect(section(page, 'General')).toHaveAttribute('aria-current', 'true')
  await section(page, 'General').focus()
  await page.keyboard.press('Tab')
  await expect(section(page, 'Appearance')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(section(page, 'Appearance')).toHaveAttribute('aria-current', 'true')
  await expect(section(page, 'General')).toHaveAttribute('aria-current', 'false')
  await page.keyboard.press('Tab')
  await expect(themeSelect(page)).toBeFocused()
  await page.keyboard.type('Nord')
  await expectPage(page, nordPage)
  await page.keyboard.press('Escape')
  await expect(page.locator('dialog')).toHaveCount(0)
  await clickMenuItem(anvil)
  await expect(section(page, 'General')).toHaveAttribute('aria-current', 'true')
})

test('Settings keeps its size in each section, and scrolls in a small window', async ({ anvil, page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const size = await settings(page).boundingBox()
  await section(page, 'Appearance').click()
  await expect(themeSelect(page)).toBeVisible()
  expect(await settings(page).boundingBox()).toEqual(size)
  await section(page, 'General').click()
  await anvil.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(700, 240))
  const mode = settings(page).getByRole('combobox', { name: 'Permission mode' })
  await expect(mode).not.toBeInViewport()
  await mode.scrollIntoViewIfNeeded()
  await expect(mode).toBeInViewport()
  await expect(section(page, 'General')).toBeInViewport()
})

test('the close button closes Settings', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await settings(page).getByRole('button', { name: 'Close Settings' }).click()
  await expect(settings(page)).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeFocused()
})
