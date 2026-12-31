import { expect, test } from './anvil'

const ERROR = 'Anvil cannot connect to the app process.'

test('opens one window with the title and start size', async ({ anvil, page }) => {
  await expect(page).toHaveTitle('Anvil')
  const area = await anvil.evaluate(({ screen }) => screen.getPrimaryDisplay().workAreaSize)
  const sizes = await anvil.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((window) => window.getSize())
  )
  expect(sizes).toEqual([[Math.min(1440, area.width), expect.any(Number)]])
  // On a small screen, macOS sometimes makes the window one pixel lower than the free area.
  expect(Math.abs(sizes[0][1] - Math.min(900, area.height))).toBeLessThanOrEqual(1)
})

test('shows the first screen after the state event arrives', async ({ page }) => {
  await expect(page.getByRole('heading')).toHaveText('What should we work on?')
  await expect(page.getByPlaceholder('Describe a task or ask a question')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Select a folder' })).toBeVisible()
  await expect(page.getByRole('status')).toHaveCount(0)
  expect(await page.evaluate(() => window.anvil.getState())).toEqual({
    type: 'state',
    workspaces: [
      {
        id: expect.any(String),
        name: 'New workspace',
        color: expect.any(String),
        front: expect.any(String)
      }
    ],
    sessions: [
      {
        id: expect.any(String),
        workspaceId: expect.any(String),
        title: 'New session',
        folder: null,
        state: 'new',
        unread: false,
        question: null,
        suggestion: null,
        workingSince: null,
        activity: null,
        background: [],
        updatedAt: null,
        options: expect.any(Object)
      }
    ],
    models: { claude: expect.any(Array), codex: [] },
    codexProblem: 'missing',
    defaults: expect.objectContaining({ model: null, modelName: null, effort: null, mode: null }),
    sound: true,
    claudeModel: null,
    usage: expect.any(Object),
    front: expect.any(String),
    saveError: null,
    closeQuestion: null
  })
})

test('keeps its colors in dark mode', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(253, 253, 253)')
  await expect(page.getByRole('heading')).toHaveCSS('color', 'rgb(43, 46, 52)')
})

test('shows no text, then an error, when no reply arrives in 5 seconds', async ({ anvil, page }) => {
  await expect(page.getByRole('heading')).toBeVisible()
  await page.clock.install({ time: 0 })
  await page.clock.pauseAt(60_000)
  await anvil.evaluate(({ BrowserWindow, ipcMain }) => {
    ipcMain.removeHandler('state')
    ipcMain.handle('state', () => new Promise(() => {}))
    // The models and the usage can load after the reload, and also send the state.
    BrowserWindow.getAllWindows()[0].webContents.send = () => {}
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
  await expect(page.getByRole('heading')).toBeVisible()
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
    await expect(page.getByRole('heading')).toBeVisible()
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
  await expect(page.getByRole('heading')).toBeVisible()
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
