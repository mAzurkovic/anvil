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
        need: null,
        question: null,
        suggestion: null,
        workingSince: null,
        activity: null,
        background: [],
        updatedAt: null,
        options: expect.any(Object)
      }
    ],
    models: { claude: expect.any(Array), codex: [], antigravity: [] },
    problems: { claude: null, codex: 'missing', antigravity: 'missing' },
    defaults: expect.objectContaining({ model: null, modelName: null, effort: null, mode: null }),
    sound: true,
    defaultModels: { claude: null, codex: null, antigravity: null },
    usage: expect.any(Object),
    front: expect.any(String),
    saveError: null,
    closeQuestion: null
  })
})

test('shows an error when the reply is an error', async ({ anvil, page }) => {
  await expect(page.getByRole('heading')).toBeVisible()
  await anvil.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('getState')
    ipcMain.handle('getState', () => {
      throw new Error('failed')
    })
  })
  await page.reload()
  await expect(page.getByRole('status')).toHaveText(ERROR)
})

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
