import type { ElectronApplication, Page } from '@playwright/test'
import type { MenuItem } from 'electron'
import {
  chooseInFolderWindow,
  confirmClose,
  endTurns,
  expect,
  FakeClaude,
  isRunning,
  sendPrompt,
  startConversation,
  test
} from './anvil'

const tabs = (page: Page) => page.locator('.tab-name')
const titles = (page: Page) => page.locator('.tab-title')
const frontTab = (page: Page) => page.locator('.tab-name[aria-current="true"] .tab-title')
const message = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const addButton = (page: Page) => page.locator('.tabs .add')
const closeButton = (page: Page, title: string) =>
  page.locator('.tabs').getByRole('button', { name: `Close ${title}`, exact: true })
const visible = (page: Page, selector: string) => page.locator(selector).filter({ visible: true })
const scrollTop = (page: Page) => visible(page, '.chat').evaluate((element) => element.scrollTop)
const distanceFromEnd = (page: Page) =>
  visible(page, '.chat').evaluate(
    (element) => element.scrollHeight - element.scrollTop - element.clientHeight
  )

async function selectFolder(anvil: ElectronApplication, page: Page, current: string, folder: string) {
  await chooseInFolderWindow(anvil, [folder])
  await page.getByRole('button', { name: current }).click()
  await expect(page.getByRole('button', { name: folder })).toBeVisible()
}

async function narrowWindow(anvil: ElectronApplication, page: Page) {
  await anvil.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(796, 900))
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(796)
}

async function startNext(page: Page, claudes: FakeClaude[], text: string) {
  const claude = new FakeClaude(`conversation-${claudes.length + 1}`)
  claudes.push(claude)
  await addButton(page).click()
  await expect(frontTab(page)).toHaveText('New session')
  await sendPrompt(page, claude, text)
  claude.begin()
  await expect(frontTab(page)).toHaveText(text)
  return claude
}

test.describe('work in two sessions', () => {
  test.beforeEach(({ anvil, page, claude, folder }) => startConversation(anvil, page, claude, folder))

  test('runs at the same time in one folder, and each chat shows only its own work', async ({ page, claude, claudes, folder }) => {
    const second = await startNext(page, claudes, 'Second')
    expect([claude.starts[0].cwd, second.starts[0].cwd]).toEqual([folder, folder])
    expect(second.starts[0].args.join(' ')).not.toContain('--resume')
    claude.openText()
    claude.addText('From first')
    second.openText()
    second.addText('From second')
    await expect(visible(page, '.answer')).toHaveText(['From second'])
    await expect(visible(page, '.prompt')).toHaveText(['Second'])
    await tabs(page).first().click()
    await expect(visible(page, '.answer')).toHaveText(['From first'])
    await expect(visible(page, '.prompt')).toHaveText(['Hello'])
    await expect(page.getByRole('status')).toHaveText('Working')
    second.answer('From second, complete')
    await tabs(page).last().click()
    await expect(visible(page, '.answer')).toHaveText(['From second, complete'])
    await expect(page.getByRole('status')).toHaveCount(0)
    claude.answer('From first, complete')
    await tabs(page).first().click()
    await expect(visible(page, '.answer')).toHaveText(['From first, complete'])
    expect([claude.promptsBeforeStop, second.promptsBeforeStop]).toEqual([[], []])
  })

  test('sends an answer, a message and Stop only to the session in front', async ({ page, claude, claudes }) => {
    const second = await startNext(page, claudes, 'Second')
    claude.askToRun('a', 'Bash', { command: 'first' })
    second.askToRun('a', 'Bash', { command: 'second' })
    await expect(visible(page, '.approval .action-box')).toHaveText(['second'])
    await page.getByRole('button', { name: 'Allow' }).click()
    await expect.poll(() => second.answers.length).toBe(1)
    await sendPrompt(page, second, 'More')
    await page.getByRole('button', { name: 'Stop' }).click()
    await expect.poll(() => second.promptsBeforeStop).toEqual([2])

    await tabs(page).first().click()
    await expect(visible(page, '.approval .action-box')).toHaveText(['first'])
    expect(claude.answers).toEqual([])
    expect(claude.promptsBeforeStop).toEqual([])
    expect(claude.prompts).toHaveLength(1)
    await page.getByRole('button', { name: 'Deny' }).click()
    await expect.poll(() => claude.answers.map(({ behavior }) => behavior)).toEqual(['deny'])
    expect(second.answers).toHaveLength(1)
  })

  test('keeps an error in its own session', async ({ page, claude, claudes }) => {
    const second = await startNext(page, claudes, 'Second')
    claude.fail('API Error: overloaded')
    await tabs(page).first().click()
    await expect(page.getByRole('alert')).toHaveText(['API Error: overloaded'])
    await sendPrompt(page, claude, 'Again')
    claude.exit(3)
    await expect(page.getByRole('alert')).toHaveCount(2)
    await tabs(page).last().click()
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(page.getByRole('status')).toHaveText('Working')
    second.answer('Still here')
    await expect(visible(page, '.answer')).toHaveText(['Still here'])

    claudes.push(claude)
    await tabs(page).first().click()
    await expect(frontTab(page)).toHaveText('Hello')
    await sendPrompt(page, claude, 'Third')
    expect(claude.starts[1].args.join(' ')).toMatch(/--resume[ =]conversation-1/)
  })
})

test.describe('name', () => {
  test('is the first 5 words of the first prompt and does not change later', async ({ anvil, page, claude, folder }) => {
    await expect(titles(page)).toHaveText(['New session'])
    await selectFolder(anvil, page, 'Select a folder', folder)
    await sendPrompt(page, claude, '  Fix\nthe   login\tbug in the web client')
    expect(await titles(page).textContent()).toBe('Fix the login bug in')
    await expect(closeButton(page, 'Fix the login bug in')).toBeVisible()
    await sendPrompt(page, claude, 'Another prompt')
    await expect(visible(page, '.prompt')).toHaveCount(2)
    await expect(titles(page)).toHaveText(['Fix the login bug in'])
  })

  test('is cut at 190 px, and the full name is in the tooltip', async ({ anvil, page, claude, folder }) => {
    await selectFolder(anvil, page, 'Select a folder', folder)
    const name = 'Internationalization configuration documentation'
    await sendPrompt(page, claude, name)
    await expect(titles(page)).toHaveText([name])
    await expect(titles(page)).toHaveCSS('text-overflow', 'ellipsis')
    const [width, textWidth] = await titles(page).evaluate((title) => [title.clientWidth, title.scrollWidth])
    expect(width).toBe(190)
    expect(textWidth).toBeGreaterThan(190)
    await expect(tabs(page)).toHaveAttribute('title', name)
    await expect(tabs(page).getByRole('img', { name: 'Claude Code' })).toHaveCount(1)
    await expect(tabs(page).getByRole('img', { name: 'Claude Code' })).toBeInViewport({ ratio: 1 })
  })
})

test.describe('new session', () => {
  test.beforeEach(({ anvil, page, claude, folder }) => startConversation(anvil, page, claude, folder))

  test('opens at the right with the folder of the workspace and the focus in its prompt box', async ({ anvil, page, claudes, folder }) => {
    await page.keyboard.press('Meta+t')
    await expect(titles(page)).toHaveText(['Hello', 'New session'])
    await expect(frontTab(page)).toHaveText('New session')
    await expect(message(page)).toBeFocused()
    await selectFolder(anvil, page, folder, '/')
    const second = new FakeClaude('conversation-2')
    claudes.push(second)
    await sendPrompt(page, second, 'Second')
    expect(second.starts[0].cwd).toBe('/')
    await expect(frontTab(page)).toHaveText('Second')
    await addButton(page).click()
    await expect(titles(page)).toHaveText(['Hello', 'Second', 'New session'])
    await expect(page.getByRole('button', { name: folder })).toBeVisible()
    await expect(message(page)).toBeFocused()
  })

  test('is the unsent one, with its text and folder, when there is one', async ({ anvil, page, folder }) => {
    await addButton(page).click()
    await selectFolder(anvil, page, folder, '/code/api')
    await message(page).fill('Unsent')
    for (const open of [() => addButton(page).click(), () => page.keyboard.press('Meta+t')]) {
      await tabs(page).first().click()
      await expect(message(page)).toHaveValue('')
      for (let count = 0; count < 2; count++) {
        await open()
        await expect(message(page)).toHaveValue('Unsent')
        await expect(message(page)).toBeFocused()
      }
      await expect(page.getByRole('button', { name: '/code/api' })).toBeVisible()
      await expect(tabs(page)).toHaveCount(2)
    }
  })

  test('keeps its folder when it starts work or closes while the folder window is open', async ({ anvil, page, claudes, folder }) => {
    await anvil.evaluate(({ dialog }) => {
      dialog.showOpenDialog = () =>
        new Promise((resolve) => {
          Object.assign(globalThis, {
            choose: () => resolve({ canceled: false, filePaths: ['/other'] })
          })
        })
    })
    const choose = () => anvil.evaluate(() => (globalThis as unknown as { choose: () => void }).choose())
    await addButton(page).click()
    await page.getByRole('button', { name: folder }).click()
    const second = new FakeClaude('conversation-2')
    claudes.push(second)
    await sendPrompt(page, second, 'Second')
    await choose()
    await addButton(page).click()
    await page.getByRole('button', { name: folder }).click()
    await closeButton(page, 'New session').click()
    await expect(titles(page)).toHaveText(['Hello', 'Second'])
    await choose()
    const { sessions } = await page.evaluate(() => window.anvil.getState())
    expect(sessions.map((session) => session.folder)).toEqual([folder, folder])
  })
})

test.describe('change of tab', () => {
  test.beforeEach(({ anvil, page, claude, folder }) => startConversation(anvil, page, claude, folder))

  test('keeps the unsent text of each session', async ({ page, claudes }) => {
    await message(page).fill('First text')
    await startNext(page, claudes, 'Second')
    await message(page).fill('Second text')
    await tabs(page).first().click()
    await expect(message(page)).toHaveValue('First text')
    await tabs(page).last().click()
    await expect(message(page)).toHaveValue('Second text')
  })

  test('keeps the scroll position and the opened parts while new text arrives', async ({ page, claude, claudes }) => {
    claude.startAction('a', 'Bash', { command: 'npm test' })
    claude.completeAction('a', 'passed')
    claude.completeText('line\n\n'.repeat(60))
    await expect(visible(page, '.answer p')).toHaveCount(60)
    await page.locator('summary').click()
    await visible(page, '.chat').hover()
    await page.mouse.wheel(0, -200)
    await expect.poll(() => distanceFromEnd(page)).toBeGreaterThan(100)
    const top = await scrollTop(page)
    await startNext(page, claudes, 'Second')
    claude.completeText('More\n\n'.repeat(60))
    await expect(page.locator('.answer p')).toHaveCount(120)
    await tabs(page).first().click()
    await expect(visible(page, '.answer')).toHaveCount(2)
    expect(await scrollTop(page)).toBe(top)
    await expect(page.locator('details .action-box')).toBeVisible()
  })

  test('closes old chats to free memory, and brings their scroll position and opened parts back', async ({ page, claude, claudes }) => {
    claude.startAction('a', 'Bash', { command: 'npm test' })
    claude.completeAction('a', 'passed')
    claude.completeText('line\n\n'.repeat(60))
    await expect(visible(page, '.answer p')).toHaveCount(60)
    await page.locator('summary').click()
    await visible(page, '.chat').hover()
    await page.mouse.wheel(0, -200)
    await expect.poll(() => distanceFromEnd(page)).toBeGreaterThan(100)
    const top = await scrollTop(page)
    for (const text of ['Second', 'Third', 'Fourth', 'Fifth', 'Sixth']) await startNext(page, claudes, text)
    await expect(page.locator('.answer')).toHaveCount(0)
    claude.completeText('More\n\n'.repeat(60))
    await tabs(page).first().click()
    await expect(visible(page, '.answer')).toHaveCount(2)
    expect(await scrollTop(page)).toBe(top)
    await expect(page.locator('details .action-box')).toBeVisible()
    // The pointer on a row prepares its chat before the click.
    for (const position of [1, 2, 3, 4, 5]) await tabs(page).nth(position).click()
    await expect(page.locator('.answer')).toHaveCount(0)
    const row = page.locator('.sidebar-sessions .sidebar-name').first()
    await row.hover()
    await expect(page.locator('.answer')).toHaveCount(2)
    await row.click()
    await expect(visible(page, '.answer')).toHaveCount(2)
    expect(await scrollTop(page)).toBe(top)
  })

  test('keeps an answer that the user did not send while many other sessions come to the front', async ({ page, claude, claudes }) => {
    const options = [{ label: 'Yes', description: '' }, { label: 'No', description: '' }]
    claude.askToRun('q', 'AskUserQuestion', {
      questions: [{ question: 'Continue?', header: 'Continue', options, multiSelect: false }]
    })
    const other = page.getByLabel('Other answer: Continue?')
    await other.fill('Not yet')
    for (const text of ['Second', 'Third', 'Fourth', 'Fifth', 'Sixth']) await startNext(page, claudes, text)
    await tabs(page).first().click()
    await expect(other).toHaveValue('Not yet')
  })

  test('shows the newest text of a chat that was at its end', async ({ page, claude, claudes }) => {
    await startNext(page, claudes, 'Second')
    claude.completeText('line\n\n'.repeat(60))
    await expect(page.locator('.answer p')).toHaveCount(60)
    await tabs(page).first().click()
    await expect(visible(page, '.answer')).toHaveCount(1)
    expect(await distanceFromEnd(page)).toBeLessThan(2)
  })

  test('moves the focus to the prompt box, also when the tab was in front', async ({ page, claudes }) => {
    await startNext(page, claudes, 'Second')
    for (const select of [
      () => tabs(page).first().click(),
      () => tabs(page).first().click(),
      () => tabs(page).last().press('Enter'),
      () => page.keyboard.press('Meta+1')
    ]) {
      await select()
      await expect(message(page)).toBeFocused()
    }
    await expect(frontTab(page)).toHaveText('Hello')
    await addButton(page).focus()
    await page.keyboard.press('Meta+1')
    await expect(message(page)).toBeFocused()
  })

  test('follows the position of the tab for Command and a number', async ({ page, claudes }) => {
    for (let number = 2; number <= 10; number++) {
      if (number === 9) {
        await page.keyboard.press('Meta+9')
        await page.waitForTimeout(200)
        await expect(frontTab(page)).toHaveText('Session 8')
      }
      await startNext(page, claudes, `Session ${number}`)
    }
    await page.keyboard.press('Meta+9')
    await expect(frontTab(page)).toHaveText('Session 9')
    await page.keyboard.press('Meta+2')
    await expect(frontTab(page)).toHaveText('Session 2')
    await closeButton(page, 'Hello').click()
    await confirmClose(page)
    await expect(tabs(page)).toHaveCount(9)
    await page.keyboard.press('Meta+2')
    await expect(frontTab(page)).toHaveText('Session 3')
  })

  test('follows the position of the tab immediately after a tab closes', async ({ page, claudes }) => {
    await startNext(page, claudes, 'Second')
    await startNext(page, claudes, 'Third')
    await endTurns(page, claudes)
    await page.evaluate(() => {
      const observer = new MutationObserver(() => {
        if (document.querySelectorAll('.tab-name').length !== 2) return
        observer.disconnect()
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', code: 'Digit1', metaKey: true }))
      })
      observer.observe(document.querySelector('.tabs')!, { childList: true, subtree: true })
    })
    await closeButton(page, 'Hello').click()
    await expect(frontTab(page)).toHaveText('Second')
  })

  test('scrolls the tab into view, also after a reload', async ({ anvil, page, claudes }) => {
    for (let number = 2; number <= 6; number++) await startNext(page, claudes, `Session ${number}`)
    await narrowWindow(anvil, page)
    await page.keyboard.press('Meta+1')
    await expect(tabs(page).first()).toBeInViewport({ ratio: 1 })
    await expect(tabs(page).last()).not.toBeInViewport()
    await page.keyboard.press('Meta+6')
    await expect(closeButton(page, 'Session 6')).toBeInViewport({ ratio: 0.9 })
    await expect(tabs(page).first()).not.toBeInViewport()
    await page.reload()
    await expect(closeButton(page, 'Session 6')).toBeInViewport({ ratio: 0.9 })
  })

  test('keeps the whole tab in view when the first prompt makes it wider', async ({ anvil, page, claudes }) => {
    await narrowWindow(anvil, page)
    for (let number = 2; number <= 4; number++) await startNext(page, claudes, `Session ${number}`)
    const name = 'Fifth session with longer name'
    await startNext(page, claudes, name)
    await expect(closeButton(page, name)).toBeInViewport({ ratio: 0.9 })
  })

  test('keeps the whole tab in view when its state makes it wider', async ({ anvil, page, claudes }) => {
    await narrowWindow(anvil, page)
    for (let number = 2; number <= 5; number++) await startNext(page, claudes, `Session ${number}`)
    const last = claudes.at(-1)!
    last.answer('Hi')
    await expect(page.getByRole('status')).toHaveCount(0)
    await page.keyboard.press('Meta+1')
    await expect(tabs(page).first()).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Meta+5')
    await expect(closeButton(page, 'Session 5')).toBeInViewport({ ratio: 0.9 })
    await sendPrompt(page, last, 'Next')
    await expect(page.getByRole('status')).toHaveText('Working')
    await expect(closeButton(page, 'Session 5')).toBeInViewport({ ratio: 0.9 })
  })

  test('keeps the scroll position of the tabs when an approval opens and closes', async ({ anvil, page, claudes }) => {
    await narrowWindow(anvil, page)
    for (let number = 2; number <= 6; number++) await startNext(page, claudes, `Session ${number}`)
    await expect(closeButton(page, 'Session 6')).toBeInViewport({ ratio: 0.9 })
    const tabBar = page.locator('.tabs')
    await tabBar.evaluate((element) => element.scrollTo(0, 0))
    claudes.at(-1)!.askToRun('ask', 'Bash', { command: 'ls' })
    await expect(tabs(page).last().getByRole('img', { name: 'Needs your answer' })).toHaveCount(1)
    expect(await tabBar.evaluate((element) => element.scrollLeft)).toBe(0)
    await visible(page, '.approval').getByRole('button', { name: 'Allow' }).click()
    await expect(tabs(page).last().getByRole('img', { name: 'Working' })).toHaveCount(1)
    expect(await tabBar.evaluate((element) => element.scrollLeft)).toBe(0)
  })
})

test.describe('close', () => {
  test.beforeEach(({ anvil, page, claude, folder }) => startConversation(anvil, page, claude, folder))

  test('stops only the Claude process of that session, during work and with an open approval', async ({ anvil, page, claude, claudes }) => {
    const errors: string[] = []
    anvil.process().stderr!.on('data', (data) => errors.push(String(data)))
    const second = await startNext(page, claudes, 'Second')
    const third = await startNext(page, claudes, 'Third')
    second.askToRun('a', 'Bash', { command: 'ls' })
    await expect(page.locator('.approval')).toHaveCount(1)
    await closeButton(page, 'Second').click()
    await confirmClose(page)
    await expect(titles(page)).toHaveText(['Hello', 'Third'])
    await expect(frontTab(page)).toHaveText('Third')
    await closeButton(page, 'Hello').click()
    await confirmClose(page)
    await expect(titles(page)).toHaveText(['Third'])
    await expect.poll(() => isRunning(second.starts[0].pid)).toBe(false)
    await expect.poll(() => isRunning(claude.starts[0].pid)).toBe(false)
    expect(second.answers.filter(({ behavior }) => behavior === 'allow')).toEqual([])
    third.answer('Still here')
    await expect(visible(page, '.answer')).toHaveText(['Still here'])
    await expect(titles(page)).toHaveText(['Third'])
    expect(errors.join('')).not.toMatch(/unhandled|uncaught/i)
  })

  test('brings the tab at the right to the front, or else the tab at the left', async ({ page, claudes }) => {
    await startNext(page, claudes, 'Second')
    await startNext(page, claudes, 'Third')
    await tabs(page).nth(1).click()
    await closeButton(page, 'Second').click()
    await confirmClose(page)
    await expect(frontTab(page)).toHaveText('Third')
    await expect(message(page)).toBeFocused()
    await page.keyboard.press('Meta+w')
    await confirmClose(page)
    await expect(titles(page)).toHaveText(['Hello'])
    await expect(frontTab(page)).toHaveText('Hello')
    await expect(message(page)).toBeFocused()
  })

  test('replaces the last tab with an empty session in the same folder', async ({ page, claude, folder }) => {
    await message(page).fill('Unsent')
    await page.keyboard.press('Meta+w')
    await confirmClose(page)
    await expect(titles(page)).toHaveText(['New session'])
    await expect(page.getByRole('heading')).toHaveText('What should we work on?')
    await expect(page.getByRole('button', { name: folder })).toBeVisible()
    await expect(message(page)).toHaveValue('')
    await expect(message(page)).toBeFocused()
    await expect(page.locator('.prompt')).toHaveCount(0)
    await expect.poll(() => isRunning(claude.starts[0].pid)).toBe(false)
  })

  test('closes one tab for a double click and leaves the focus in the prompt box', async ({ page, claudes }) => {
    await startNext(page, claudes, 'Second')
    await startNext(page, claudes, 'Third')
    await endTurns(page, claudes)
    await tabs(page).first().click()
    const { x, y } = (await closeButton(page, 'Hello').boundingBox())!
    await page.mouse.move(x + 5, y + 5)
    await page.mouse.down()
    await page.mouse.up()
    await expect(frontTab(page)).toHaveText('Second')
    const next = (await closeButton(page, 'Second').boundingBox())!
    await page.mouse.move(next.x + 5, next.y + 5)
    await page.mouse.down({ clickCount: 2 })
    await page.mouse.up({ clickCount: 2 })
    await expect(message(page)).toBeFocused()
    await page.waitForTimeout(200)
    await expect(titles(page)).toHaveText(['Second', 'Third'])
  })

  test('keeps the front tab when the second click of a double click hits the name of a wider tab', async ({ page, claudes }) => {
    await startNext(page, claudes, 'Second session with longer name')
    await startNext(page, claudes, 'Third')
    await endTurns(page, claudes)
    const { x, y } = (await closeButton(page, 'Hello').boundingBox())!
    await page.mouse.move(x + 5, y + 5)
    await page.mouse.down()
    await page.mouse.up()
    await expect(tabs(page)).toHaveCount(2)
    await page.mouse.down({ clickCount: 2 })
    await page.mouse.up({ clickCount: 2 })
    await page.waitForTimeout(200)
    await expect(titles(page)).toHaveText(['Second session with longer name', 'Third'])
    await expect(frontTab(page)).toHaveText('Third')
  })

  test('closes the tab that Command and a number selected immediately before Command-W', async ({ page, claudes }) => {
    await startNext(page, claudes, 'Second')
    await endTurns(page, claudes)
    await tabs(page).first().click()
    await expect(frontTab(page)).toHaveText('Hello')
    await page.evaluate(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit2', key: '2', metaKey: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'w', metaKey: true }))
    })
    await expect(titles(page)).toHaveText(['Hello'])
  })

  test('raises no error in the page when Command-W closes an idle chat', async ({ page, claude }) => {
    const errors: Error[] = []
    page.on('pageerror', (error) => errors.push(error))
    claude.answer('Done')
    await expect(visible(page, '.answer')).toHaveText(['Done'])
    await page.waitForTimeout(300)
    await page.keyboard.press('Meta+w')
    await expect(titles(page)).toHaveText(['New session'])
    await page.waitForTimeout(200)
    expect(errors).toEqual([])
  })

  test('closes one tab while Command-W is held down, and keeps the window open', async ({ anvil, page, claudes }) => {
    await startNext(page, claudes, 'Second')
    await startNext(page, claudes, 'Third')
    await endTurns(page, claudes)
    await page.keyboard.down('Meta')
    await page.keyboard.down('w')
    await expect(titles(page)).toHaveText(['Hello', 'Second'])
    await page.keyboard.down('w')
    await page.keyboard.down('w')
    await page.waitForTimeout(200)
    await expect(titles(page)).toHaveText(['Hello', 'Second'])
    await page.keyboard.up('w')
    await page.keyboard.up('Meta')
    expect(anvil.windows()).toHaveLength(1)
  })
})

test('replaces a closed session that had no folder with one that has none', async ({ page }) => {
  const id = () => page.evaluate(async () => (await window.anvil.getState()).front)
  const closed = await id()
  await message(page).fill('Unsent')
  await closeButton(page, 'New session').click()
  await expect(message(page)).toHaveValue('')
  await expect(page.getByRole('button', { name: 'Select a folder' })).toBeVisible()
  expect(await id()).not.toBe(closed)
})

test('has no menu item that uses Command-W', async ({ anvil, page }) => {
  test.skip(process.platform !== 'darwin', 'The default menu shortcuts are different on Linux.')
  await expect(message(page)).toBeVisible()
  const shortcuts = await anvil.evaluate(({ Menu }) => {
    type RoleItem = MenuItem & { getDefaultRoleAccelerator(): string | undefined }
    const all = (items: MenuItem[]): string[] =>
      items.flatMap((item) => [
        String(item.accelerator ?? (item as RoleItem).getDefaultRoleAccelerator()),
        ...all(item.submenu?.items ?? [])
      ])
    return all(Menu.getApplicationMenu()!.items)
  })
  expect(shortcuts.join()).toMatch(/\+Q/i)
  expect(shortcuts.join()).not.toMatch(/\+W\b/i)
})

test('a command for an unknown session or workspace changes nothing', async ({ page }) => {
  await expect(message(page)).toBeVisible()
  await expect
    .poll(() => page.evaluate(async () => (await window.anvil.getState()).usage.updatedAt))
    .not.toBeNull()
  const [before, items, after] = await page.evaluate(async () => {
    const { anvil } = window
    const before = await anvil.getState()
    await anvil.showSession('unknown')
    await anvil.closeSession('unknown')
    await anvil.send('unknown', 'Hello')
    await anvil.answer('unknown', 'a', true)
    await anvil.stop('unknown')
    await anvil.renameWorkspace('unknown', 'Name')
    await anvil.setWorkspaceColor('unknown', '#1f6fb2')
    await anvil.renameSession('unknown', 'Name')
    await anvil.closeWorkspace('unknown')
    await anvil.createSession('unknown')
    return [before, await anvil.loadItems('unknown'), await anvil.getState()] as const
  })
  expect(after).toEqual(before)
  expect(items).toEqual([])
})

test('a reload during work keeps the tabs, their chats and the front tab', async ({ anvil, page, claude, claudes, folder }) => {
  await startConversation(anvil, page, claude, folder)
  const second = await startNext(page, claudes, 'Second')
  await addButton(page).click()
  await selectFolder(anvil, page, folder, '/code/api')
  await tabs(page).nth(1).click()
  await expect(frontTab(page)).toHaveText('Second')
  await message(page).fill('Unsent')
  claude.openText()
  claude.addText('Before')
  await expect(page.locator('.answer')).toHaveText(['Before'])
  const reloaded = page.evaluate(() => location.reload())
  claude.addText(' during')
  second.completeText('Second during')
  await reloaded
  await expect(titles(page)).toHaveText(['Hello', 'Second', 'New session'])
  await expect(frontTab(page)).toHaveText('Second')
  await expect(message(page)).toHaveValue('')
  await expect(visible(page, '.answer')).toHaveText(['Second during'])
  claude.addText(' after')
  await tabs(page).first().click()
  await expect(visible(page, '.answer')).toHaveText(['Before during after'])
  await expect(page.getByRole('status')).toHaveText('Working')
  await tabs(page).last().click()
  await expect(page.getByRole('button', { name: '/code/api' })).toBeVisible()
  expect([claude.starts.length, second.starts.length]).toEqual([1, 1])
})

test('all Claude processes stop when the window closes', async ({ anvil, page, claude, claudes, folder }) => {
  await startConversation(anvil, page, claude, folder)
  const second = await startNext(page, claudes, 'Second')
  const exited = new Promise((resolve) => anvil.process().once('exit', resolve))
  await page.close()
  expect(await exited).toBe(0)
  for (const { starts } of [claude, second]) {
    await expect.poll(() => isRunning(starts[0].pid)).toBe(false)
  }
})
