import type { ElectronApplication, Page } from '@playwright/test'
import { once } from 'node:events'
import { readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import {
  clickMenuItem,
  closeQuestion,
  confirmClose,
  expect,
  isRunning,
  quitForShutdown,
  selectFolder,
  sendPrompt,
  startConversation,
  startIn,
  startNext,
  test,
  type FakeClaude
} from './anvil'

const titles = (page: Page) => page.locator('.tab-title')
const front = (page: Page) => page.locator('.tab-name[aria-current="true"] .tab-title')
const message = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const answer = (page: Page) => page.locator('.answer').filter({ visible: true })
const working = (page: Page) => page.getByRole('img', { name: 'Working' })
const cancel = (page: Page) => closeQuestion(page).getByRole('button', { name: 'Cancel' })
const confirmQuit = (page: Page) =>
  closeQuestion(page).getByRole('button', { name: 'Stop and quit' }).click()
const quit = (anvil: ElectronApplication) =>
  anvil.evaluate(({ app }) => void setTimeout(() => app.quit()))
const pidOf = (claude: FakeClaude) => claude.starts[0].pid

async function closeWorkspace(page: Page, name: string) {
  await page.getByRole('button', { name: `Options for ${name}`, exact: true }).click()
  await page.locator('.menu:popover-open').getByRole('button', { name: 'Close', exact: true }).click()
}

async function expectQuestion(page: Page, title: string, text: string, button: string) {
  const question = page.getByRole('dialog', { name: title, exact: true })
  await expect(question).toBeVisible()
  await expect(question.getByRole('paragraph')).toHaveText(text, { useInnerText: true })
  await expect(question.getByRole('button')).toHaveText(['Cancel', button])
  await expect(cancel(page)).toBeFocused()
}

async function ignoreStop(page: Page, claude: FakeClaude) {
  claude.ignoreStop()
  claude.completeText('Ignores the stop')
  await expect(answer(page)).toHaveText(['Ignores the stop'])
}

test.describe('close of a session that works', () => {
  test.beforeEach(({ anvil, page, claude, folder }) => startConversation(anvil, page, claude, folder))

  for (const [way, close] of [
    ['the x of its tab', (page: Page) => page.locator('.tabs').getByRole('button', { name: 'Close Hello' }).click()],
    ['the x of its row', (page: Page) => page.locator('.sidebar').getByRole('button', { name: 'Close Hello' }).click()],
    ['Command-W', (page: Page) => page.keyboard.press('Meta+w')]
  ] as const) {
    test(`asks with ${way}, and changes nothing after a cancel`, async ({ page, claude }) => {
      await message(page).fill('Unsent')
      for (const answerNo of [() => cancel(page).click(), () => page.keyboard.press('Escape')]) {
        await close(page)
        await expectQuestion(
          page,
          'Stop the agent and close?',
          '"Hello" is still working.\nIts chat will be deleted.',
          'Stop and close'
        )
        await answerNo()
        await expect(closeQuestion(page)).toHaveCount(0)
        await expect(front(page)).toHaveText('Hello')
        await expect(message(page)).toHaveValue('Unsent')
        await expect(message(page)).toBeFocused()
      }
      claude.answer('Still here')
      await expect(answer(page)).toHaveText(['Still here'])
    })
  }

  test('asks while the agent waits for an approval', async ({ page, claude }) => {
    claude.askToRun('ask', 'Bash', { command: 'ls' })
    await expect(page.getByRole('button', { name: 'Allow' })).toBeVisible()
    await page.keyboard.press('Meta+w')
    await expect(closeQuestion(page)).toContainText('"Hello" is still working.')
  })

  test('keeps the question after a click outside, other shortcuts, a reload and the end of the turn', async ({ anvil, page, claude }) => {
    await page.keyboard.press('Meta+t')
    await page.keyboard.press('Meta+1')
    await expect(front(page)).toHaveText('Hello')
    await page.keyboard.press('Meta+w')
    await expect(closeQuestion(page)).toBeVisible()
    await page.mouse.click(5, 500)
    for (const key of ['k', ',', 't', 'w', '2']) await page.keyboard.press(`Meta+${key}`)
    await quit(anvil)
    claude.answer('Done')
    await expect(working(page)).toHaveCount(0)
    await page.reload()
    await expectQuestion(
      page,
      'Stop the agent and close?',
      '"Hello" is still working.\nIts chat will be deleted.',
      'Stop and close'
    )
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await expect(titles(page)).toHaveText(['Hello', 'New session'])
    await expect(front(page)).toHaveText('Hello')
    await confirmClose(page)
    await expect(titles(page)).toHaveText(['New session'])
  })

  test('keeps the focus on Cancel after a click outside or on the text', async ({ page }) => {
    await page.keyboard.press('Meta+w')
    await expect(cancel(page)).toBeFocused()
    await page.mouse.click(5, 500)
    await expect(cancel(page)).toBeFocused()
    await closeQuestion(page).getByRole('paragraph').click()
    await expect(cancel(page)).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(closeQuestion(page)).toHaveCount(0)
    await expect(titles(page)).toHaveText(['Hello'])
  })

  test('opens no new session with Command-T immediately after Command-W', async ({ page }) => {
    await page.evaluate(() => {
      for (const key of ['w', 't']) {
        window.dispatchEvent(new KeyboardEvent('keydown', { key, metaKey: true }))
      }
    })
    await expect(closeQuestion(page)).toBeVisible()
    await cancel(page).click()
    await expect(closeQuestion(page)).toHaveCount(0)
    await expect(titles(page)).toHaveText(['Hello'])
  })

  test('does not change the session in front with Command-2 immediately after Command-W', async ({ page }) => {
    await page.keyboard.press('Meta+t')
    await expect(front(page)).toHaveText('New session')
    await page.keyboard.press('Meta+1')
    await expect(front(page)).toHaveText('Hello')
    await page.evaluate(() => {
      for (const code of ['KeyW', 'Digit2']) {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: code.at(-1), code, metaKey: true }))
      }
    })
    await expect(closeQuestion(page)).toBeVisible()
    await cancel(page).click()
    await expect(closeQuestion(page)).toHaveCount(0)
    await expect(front(page)).toHaveText('Hello')
  })

  test('does not open Settings from the menu while the question shows', async ({ anvil, page }) => {
    await page.keyboard.press('Meta+w')
    await expect(closeQuestion(page)).toBeVisible()
    await clickMenuItem(anvil)
    await cancel(page).click()
    await expect(closeQuestion(page)).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('forces an agent to stop that continues for 5 seconds', async ({ page, claude }) => {
    await ignoreStop(page, claude)
    await page.keyboard.press('Meta+w')
    await confirmClose(page)
    const start = Date.now()
    await expect(titles(page)).toHaveText(['New session'])
    expect(isRunning(pidOf(claude))).toBe(true)
    await expect.poll(() => isRunning(pidOf(claude)), { timeout: 10_000, intervals: [100] }).toBe(false)
    expect(Date.now() - start).toBeGreaterThan(3500)
    expect(Date.now() - start).toBeLessThan(5500)
  })
})

test('has the text sizes of Settings', async ({ anvil, page, claude, folder }) => {
  const sizes = (selector: string) =>
    page.locator(selector).first().evaluate((element) => {
      const { fontSize, fontWeight } = getComputedStyle(element)
      return [fontSize, fontWeight]
    })
  await startConversation(anvil, page, claude, folder)
  await page.keyboard.press('Meta+,')
  const settings = [await sizes('.settings h2'), await sizes('.settings label')]
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.keyboard.press('Meta+w')
  expect([await sizes('.close-question h2'), await sizes('.close-question p')]).toEqual(settings)
})

test('scrolls to the title of the question when the session name is very long', async ({ anvil, page, claude, folder }) => {
  await selectFolder(anvil, page, folder)
  await sendPrompt(page, claude, 'a'.repeat(3000))
  await page.keyboard.press('Meta+w')
  await expect(cancel(page)).toBeFocused()
  await closeQuestion(page).hover()
  await page.mouse.wheel(0, -5000)
  await expect
    .poll(() => closeQuestion(page).evaluate((question) =>
      question.querySelector('h2')!.getBoundingClientRect().top - question.getBoundingClientRect().top
    ))
    .toBeGreaterThanOrEqual(0)
})

test('closes a session without a question while Anvil asks for a new conversation', async ({ anvil, page, claude, folder, launch }) => {
  await startConversation(anvil, page, claude, folder)
  // Anvil can continue the conversation only after it knows the ID.
  claude.answer('Hi')
  await expect(page.locator('.answer')).toHaveText('Hi')
  await quitForShutdown(anvil)
  const after = await (await launch()).firstWindow()
  await sendPrompt(after, claude, 'Next')
  claude.failToContinue('No conversation found with session ID: conversation-1')
  await expect(after.getByRole('region', { name: 'Start a new conversation?' })).toBeVisible()
  await after.keyboard.press('Meta+w')
  await expect(titles(after)).toHaveText(['New session'])
})

test.describe('close of a workspace', () => {
  test('counts the agents that work and the chats, and keeps the project files', async ({ anvil, page, claude, claudes, folder }) => {
    await writeFile(join(folder, 'work.txt'), 'done')
    await startConversation(anvil, page, claude, folder)
    const second = await startNext(page, claudes, 'Second')
    const third = await startNext(page, claudes, 'Third')
    await page.keyboard.press('Meta+t')
    claude.answer('Hi')
    await expect(page.locator('.tabs').getByRole('img', { name: 'Working' })).toHaveCount(2)
    const name = basename(folder)
    const text = 'All 3 chats in it will be deleted.'
    await closeWorkspace(page, name)
    await expectQuestion(page, `Stop 2 agents and close "${name}"?`, text, 'Stop and close')
    await cancel(page).click()
    await expect(titles(page)).toHaveText(['Hello', 'Second', 'Third', 'New session'])
    third.answer('Hi')
    await expect(page.locator('.tabs').getByRole('img', { name: 'Working' })).toHaveCount(1)
    await closeWorkspace(page, name)
    await expectQuestion(page, `Stop 1 agent and close "${name}"?`, text, 'Stop and close')
    await confirmClose(page)
    await expect(titles(page)).toHaveText(['New session'])
    for (const agent of [claude, second, third]) {
      await expect.poll(() => isRunning(pidOf(agent))).toBe(false)
    }
    expect(await readFile(join(folder, 'work.txt'), 'utf8')).toBe('done')
  })

  test('names the only chat', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    const name = basename(folder)
    await closeWorkspace(page, name)
    await expectQuestion(
      page,
      `Stop 1 agent and close "${name}"?`,
      'The chat in it will be deleted.',
      'Stop and close'
    )
  })

  test('asks nothing when only another workspace works', async ({ anvil, page, claude, claudes, folder }) => {
    await startConversation(anvil, page, claude, folder)
    claude.answer('Hi')
    await expect(working(page)).toHaveCount(0)
    await startIn(anvil, page, claudes, join(folder, 'api'), 'Other')
    await closeWorkspace(page, basename(folder))
    await expect(page.getByRole('button', { name: `Options for ${basename(folder)}` })).toHaveCount(0)
    await expect(closeQuestion(page)).toHaveCount(0)
    await expect(front(page)).toHaveText('Other')
  })
})

test.describe('quit', () => {
  test.beforeEach(({ anvil, page, claude, folder }) => startConversation(anvil, page, claude, folder))

  test('asks one question for all workspaces, and then stops all agents before Anvil ends', async ({ anvil, page, claude, claudes, folder }) => {
    const other = await startIn(anvil, page, claudes, join(folder, 'api'), 'Other')
    const ready = await startNext(page, claudes, 'Ready')
    await ignoreStop(page, ready)
    ready.end()
    await expect(page.locator('.tabs').getByRole('img', { name: 'Working' })).toHaveCount(1)
    await quit(anvil)
    await quit(anvil)
    await expectQuestion(
      page,
      'Stop 2 agents and quit?',
      'You can continue the chats after a restart.',
      'Stop and quit'
    )
    await expect(closeQuestion(page)).toHaveCount(1)
    const exited = once(anvil.process(), 'exit')
    await confirmQuit(page)
    expect(await exited).toEqual([0, null])
    expect([claude, other, ready].map((agent) => isRunning(pidOf(agent)))).toEqual([false, false, false])
  })

  test('asks for the red window button, and continues after a cancel', async ({ anvil, page, claude }) => {
    await message(page).fill('Unsent')
    await anvil.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    await expectQuestion(
      page,
      'Stop 1 agent and quit?',
      'You can continue the chats after a restart.',
      'Stop and quit'
    )
    await cancel(page).click()
    await expect(closeQuestion(page)).toHaveCount(0)
    await expect(message(page)).toHaveValue('Unsent')
    claude.answer('Still here')
    await expect(answer(page)).toHaveText(['Still here'])
    const exited = once(anvil.process(), 'exit')
    await anvil.evaluate(({ BrowserWindow }) => void setTimeout(() => BrowserWindow.getAllWindows()[0].close()))
    expect(await exited).toEqual([0, null])
    expect(isRunning(pidOf(claude))).toBe(false)
  })

  test('shows a minimized window with the question', async ({ anvil, page }) => {
    await anvil.evaluate(({ app, BrowserWindow }) => {
      const [window] = BrowserWindow.getAllWindows()
      const shown: string[] = []
      Object.assign(globalThis, { shown })
      window.restore = () => void shown.push('restore')
      window.show = () => void shown.push('show')
      app.show = () => {}
      app.focus = () => {}
    })
    await quit(anvil)
    await expect(closeQuestion(page)).toBeVisible()
    expect(await anvil.evaluate(() => (globalThis as unknown as { shown: string[] }).shown)).toEqual(['restore', 'show'])
  })

  test('shows the question above search, which stays open after a cancel', async ({ anvil, page }) => {
    await page.keyboard.press('Meta+k')
    await page.keyboard.type('Hel')
    await quit(anvil)
    await expect(cancel(page)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(closeQuestion(page)).toHaveCount(0)
    await expect(page.getByRole('combobox', { name: 'Search sessions and workspaces' })).toHaveValue('Hel')
    await expect(page.getByRole('combobox', { name: 'Search sessions and workspaces' })).toBeFocused()
  })

  test('keeps Settings open after Escape on the question, also after an earlier question', async ({ anvil, page }) => {
    const expectDialogsWithoutUserAction = (names: string[]) =>
      expect
        .poll(() => anvil.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(
            `[...document.querySelectorAll('dialog')].map((dialog) => dialog.ariaLabel ?? 'Question')`
          )
        ))
        .toEqual(names)

    await page.keyboard.press('Meta+k')
    await expectDialogsWithoutUserAction(['Search'])
    await quit(anvil)
    await expectDialogsWithoutUserAction(['Search', 'Question'])
    await page.keyboard.press('Tab')
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Escape')
    await expectDialogsWithoutUserAction(['Search'])
    await page.keyboard.press('Escape')
    await expectDialogsWithoutUserAction([])
    await page.keyboard.press('Meta+,')
    await expectDialogsWithoutUserAction(['Settings'])
    await quit(anvil)
    await expectDialogsWithoutUserAction(['Settings', 'Question'])
    await page.keyboard.press('Escape')
    await expectDialogsWithoutUserAction(['Settings'])
  })

  test('asks when the page cannot load the chats', async ({ anvil, page, claude }) => {
    await anvil.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('session.load')
      ipcMain.handle('session.load', () => Promise.reject(new Error('No chats')))
    })
    await page.reload()
    await expect(page.getByRole('status')).toHaveText('Anvil cannot connect to the app process.')
    await quit(anvil)
    await expect(cancel(page)).toBeFocused()
    const exited = once(anvil.process(), 'exit')
    await confirmQuit(page)
    expect(await exited).toEqual([0, null])
    expect(isRunning(pidOf(claude))).toBe(false)
  })

  test('asks nothing after a crash of the page', async ({ anvil, claude }) => {
    await anvil.evaluate(({ BrowserWindow }) => {
      const { webContents } = BrowserWindow.getAllWindows()[0]
      const gone = new Promise((resolve) => webContents.once('render-process-gone', resolve))
      webContents.forcefullyCrashRenderer()
      return gone.then(() => {})
    })
    const exited = once(anvil.process(), 'exit')
    await quit(anvil)
    expect(await exited).toEqual([0, null])
    expect(isRunning(pidOf(claude))).toBe(false)
  })

  test('waits for the agent of a session that the user closed immediately before', async ({ anvil, page, claude }) => {
    await ignoreStop(page, claude)
    await page.keyboard.press('Meta+w')
    await confirmClose(page)
    await expect(titles(page)).toHaveText(['New session'])
    const exited = once(anvil.process(), 'exit')
    await quit(anvil)
    expect(await exited).toEqual([0, null])
    expect(isRunning(pidOf(claude))).toBe(false)
  })

  test('needs no answer when the Mac shuts down, also while a question shows', async ({ anvil, page, claude, launch }) => {
    await quit(anvil)
    await expect(closeQuestion(page)).toBeVisible()
    await quitForShutdown(anvil)
    expect(isRunning(pidOf(claude))).toBe(false)
    const after = await (await launch()).firstWindow()
    await expect(after.locator('.messages .info')).toHaveText(['Anvil quit before Claude finished.'])
    await expect(closeQuestion(after)).toHaveCount(0)
  })
})
