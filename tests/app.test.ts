import { _electron, expect, test as base, type ElectronApplication, type Page } from '@playwright/test'

const ERROR = 'Anvil cannot connect to the app process.'

const test = base.extend<{ anvil: ElectronApplication; page: Page }>({
  anvil: async ({}, use) => {
    const anvil = await _electron.launch({ args: ['.'] })
    await use(anvil)
    await anvil.close()
  },
  page: async ({ anvil }, use) => {
    await use(await anvil.firstWindow())
  }
})

test('opens one window with the title and start size', async ({ anvil, page }) => {
  await expect(page).toHaveTitle('Anvil')
  const area = await anvil.evaluate(({ screen }) => screen.getPrimaryDisplay().workAreaSize)
  const sizes = await anvil.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((window) => window.getSize())
  )
  expect(sizes).toEqual([[Math.min(1440, area.width), Math.min(900, area.height)]])
})

test('shows only the connected status after the state event arrives', async ({ page }) => {
  await expect(page.locator('body')).toHaveText('Connected')
  expect(await page.evaluate(() => window.anvil.getState())).toEqual({
    type: 'state',
    workspaces: [],
    sessions: []
  })
})

test('keeps its colors in dark mode', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await expect(page.getByRole('status')).toHaveCSS('color', 'rgb(43, 46, 52)')
})

test('shows no text, then an error, when no reply arrives in 5 seconds', async ({ anvil, page }) => {
  await expect(page.getByRole('status')).toHaveText('Connected')
  await page.clock.install()
  await anvil.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('state')
    ipcMain.handle('state', () => new Promise(() => {}))
  })
  await page.reload()
  await page.getByRole('status').waitFor({ state: 'attached' })
  await page.clock.runFor(4900)
  await expect(page.getByRole('status')).toBeEmpty()
  const logged = page.waitForEvent('console', (message) => message.type() === 'error')
  await page.clock.runFor(200)
  expect((await logged).text()).toContain('No reply in 5 seconds')
  await expect(page.getByRole('status')).toHaveText(ERROR)
})

test('shows an error when the reply is an error', async ({ anvil, page }) => {
  await expect(page.getByRole('status')).toHaveText('Connected')
  await anvil.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('state')
    ipcMain.handle('state', () => {
      throw new Error('failed')
    })
  })
  await page.reload()
  await expect(page.getByRole('status')).toHaveText(ERROR)
})

for (const reply of [
  {},
  { type: 'state' },
  { type: 'state', workspaces: null, sessions: [] },
  { type: 'state', workspaces: [], sessions: 'x' }
]) {
  test(`shows an error when the reply is ${JSON.stringify(reply)}`, async ({ anvil, page }) => {
    await expect(page.getByRole('status')).toHaveText('Connected')
    await anvil.evaluate(({ ipcMain }, reply) => {
      ipcMain.removeHandler('state')
      ipcMain.handle('state', () => reply)
    }, reply)
    await page.reload()
    await expect(page.getByRole('status')).toHaveText(ERROR)
  })
}

test('quits when the window closes', async ({ anvil, page }) => {
  const exited = new Promise((resolve) => anvil.process().once('exit', resolve))
  await page.close()
  expect(await exited).toBe(0)
})

test('gives the UI no access to files or Node.js', async ({ page }) => {
  await expect(page.getByRole('status')).toHaveText('Connected')
  const access = await page.evaluate(async (file) => ({
    require: 'require' in window,
    process: 'process' in window,
    file: await fetch(file).then(
      () => true,
      () => false
    )
  }), `file://${__filename}`)
  expect(access).toEqual({ require: false, process: false, file: false })
})
