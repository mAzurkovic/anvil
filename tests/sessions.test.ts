import type { ElectronApplication, Page } from '@playwright/test'
import type { MenuItem } from 'electron'
import {
  chooseInFolderWindow,
  confirmClose,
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

async function selectFolder(anvil: ElectronApplication, page: Page, current: string, folder: string) {
  await chooseInFolderWindow(anvil, [folder])
  await page.getByRole('button', { name: current }).click()
  await expect(page.getByRole('button', { name: folder })).toBeVisible()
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
    await expect(page.getByRole('status')).toHaveText(/\d+s$/)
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
    await expect(page.getByRole('status')).toHaveText(/\d+s$/)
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

  test('changes from the tab bar with Enter or a click outside, and stays with Escape or no text', async ({ anvil, page, claude, claudes, folder }) => {
    const field = page.locator('.tabs').getByRole('textbox', { name: 'Session name' })
    const sidebarNames = page.locator('.sidebar-sessions .sidebar-text')
    await startConversation(anvil, page, claude, folder)
    await startNext(page, claudes, 'Second')
    await titles(page).first().dblclick()
    await expect(field).toBeFocused()
    await expect(field).toHaveValue('Hello')
    await expect(field).toHaveAttribute('aria-current', 'true')
    await field.click()
    await expect(field).toBeFocused()
    await field.fill('  Auth fix ')
    await field.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
    await page.waitForTimeout(200)
    await expect(field).toBeFocused()
    await field.press('Enter')
    await expect(titles(page)).toHaveText(['Auth fix', 'Second'])
    await expect(sidebarNames).toHaveText(['Auth fix', 'Second'])
    await expect(message(page)).toBeFocused()

    await page.getByRole('button', { name: 'Hide sidebar' }).click()
    await titles(page).first().dblclick()
    await field.fill('Billing')
    await visible(page, '.messages').click()
    await expect(titles(page)).toHaveText(['Billing', 'Second'])
    await page.getByRole('button', { name: 'Show sidebar' }).click()
    await expect(sidebarNames).toHaveText(['Billing', 'Second'])

    await titles(page).first().dblclick()
    await field.fill('Other')
    await field.press('Escape')
    await expect(field).toHaveCount(0)
    await page.waitForTimeout(200)
    await expect(titles(page)).toHaveText(['Billing', 'Second'])
    await expect(sidebarNames).toHaveText(['Billing', 'Second'])
    await expect(message(page)).toBeFocused()

    await titles(page).first().dblclick()
    await field.fill('   ')
    await field.press('Enter')
    await expect(field).toHaveCount(0)
    await page.waitForTimeout(200)
    await expect(titles(page)).toHaveText(['Billing', 'Second'])
    await expect(sidebarNames).toHaveText(['Billing', 'Second'])

    await addButton(page).click()
    await expect(titles(page)).toHaveText(['Billing', 'Second', 'New session'])
    await closeButton(page, 'New session').dblclick()
    await expect(titles(page)).toHaveText(['Billing', 'Second'])
    await expect(field).toHaveCount(0)
  })

  test('renames from the tab right-click menu', async ({ anvil, page, claude, claudes, folder }) => {
    const field = page.locator('.tabs').getByRole('textbox', { name: 'Session name' })
    const menu = page.locator('.tab-menu:popover-open')
    const sidebarNames = page.locator('.sidebar-sessions .sidebar-text')
    await startConversation(anvil, page, claude, folder)
    await startNext(page, claudes, 'Second')

    await titles(page).first().click({ button: 'right' })
    await expect(menu).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)

    await titles(page).first().click({ button: 'right' })
    await menu.getByRole('button', { name: 'Rename', exact: true }).click()
    await expect(menu).toHaveCount(0)
    await expect(field).toBeFocused()
    await expect(field).toHaveValue('Hello')
    await field.fill('Payments')
    await field.press('Enter')
    await expect(titles(page)).toHaveText(['Payments', 'Second'])
    await expect(sidebarNames).toHaveText(['Payments', 'Second'])
    await expect(frontTab(page)).toHaveText('Second')

    await page.getByRole('button', { name: 'Hide sidebar' }).click()
    await titles(page).last().click({ button: 'right' })
    await menu.getByRole('button', { name: 'Rename', exact: true }).click()
    await field.fill('Search')
    await visible(page, '.messages').click()
    await expect(titles(page)).toHaveText(['Payments', 'Search'])
    await page.getByRole('button', { name: 'Show sidebar' }).click()
    await expect(sidebarNames).toHaveText(['Payments', 'Search'])
  })
})

test.describe('new session', () => {
  test.beforeEach(({ anvil, page, claude, folder }) => startConversation(anvil, page, claude, folder))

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
  await expect(page.getByRole('status')).toHaveText(/\d+s$/)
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
