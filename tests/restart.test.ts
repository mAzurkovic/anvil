import type { ElectronApplication, Page } from '@playwright/test'
import electron from 'electron'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  chooseInFolderWindow,
  confirmClose,
  expect,
  FakeClaude,
  hiddenArgs,
  isRunning,
  quitForShutdown,
  selectFolder,
  sendPrompt,
  startConversation,
  startNext,
  test as base
} from './anvil'

const test = base.extend<{ restart: () => Promise<{ anvil: ElectronApplication; page: Page }> }>({
  restart: async ({ anvil, launch }, use) => {
    let current = anvil
    await use(async () => {
      await quitForShutdown(current)
      current = await launch()
      return { anvil: current, page: await current.firstWindow() }
    })
  }
})

const resume = (id: string) => new RegExp(`--resume[ =]${id}\\b`)
const message = (page: Page) => page.getByRole('textbox', { name: 'Message' }).filter({ visible: true })
const visible = (page: Page, selector: string) => page.locator(selector).filter({ visible: true })
const prompts = (page: Page) => visible(page, '.prompt')
const notices = (page: Page) => visible(page, '.messages .notice')
const infos = (page: Page) => visible(page, '.messages .info')
const working = (page: Page) => visible(page, '.work-status')
const frontTab = (page: Page) => page.locator('.tab-name[aria-current="true"] .tab-title')
const titles = (page: Page) => page.locator('.tab-title')
const question = (page: Page) => page.getByRole('region', { name: 'Start a new conversation?' })
const startNew = (page: Page) => page.getByRole('button', { name: 'Start new conversation' })
const cancel = (page: Page) => page.getByRole('button', { name: 'Cancel' })
const texts = (claude: FakeClaude) => claude.prompts.map(({ text }) => text)
const databaseFile = (dataFolder: string) => join(dataFolder, 'anvil-dev.db')

const lost = 'No conversation found with session ID: conversation-1'
const quitNotice = 'Anvil quit before Claude finished.'
const newNotice = 'A new conversation started.'

const getState = (page: Page) =>
  page.evaluate(async () => {
    const { usage, codexProblem, defaults, sessions, ...saved } = await window.anvil.getState()
    // Anvil asks the agents for their own settings again after a restart.
    for (const options of [defaults, ...sessions.map(({ options }) => options)]) delete options.own
    return { ...saved, defaults, sessions }
  })

async function getChats(page: Page) {
  return page.evaluate(async () => {
    const { sessions } = await window.anvil.getState()
    return Promise.all(sessions.map(({ id }) => window.anvil.loadItems(id)))
  })
}

async function answerFirst(anvil: ElectronApplication, page: Page, claude: FakeClaude, folder: string) {
  await startConversation(anvil, page, claude, folder)
  claude.answer('Hi')
  await expect(visible(page, '.answer')).toHaveText('Hi')
  await expect(working(page)).toHaveCount(0)
}

async function sendAndLose(page: Page, claude: FakeClaude, text: string, error = lost) {
  await sendPrompt(page, claude, text)
  claude.failToContinue(error)
  await expect(question(page)).toBeVisible()
}

async function readAll(folder: string) {
  const files = await readdir(folder, { recursive: true, withFileTypes: true })
  const contents = await Promise.all(
    files.filter((file) => file.isFile()).map((file) => readFile(join(file.parentPath, file.name)))
  )
  return Buffer.concat(contents)
}

async function startAndQuit(dataFolder: string) {
  const child = spawn(electron as unknown as string, [...hiddenArgs, `--user-data-dir=${dataFolder}`])
  let errors = ''
  child.stderr.on('data', (text) => { errors += text })
  await once(child, 'close')
  return errors
}

test('keeps the workspaces, the sessions and what is in front', async ({ anvil, page, claude, claudes, folder, restart }) => {
  const other = join(folder, 'other')
  await mkdir(other)
  await answerFirst(anvil, page, claude, folder)
  const second = await startNext(page, claudes, 'Second')
  second.answer('Hi')
  await expect(working(page)).toHaveCount(0)
  await titles(page).first().click()
  await expect(frontTab(page)).toHaveText('Hello')
  await page.locator('.sidebar .add').click()
  await expect(titles(page)).toHaveText(['New session'])
  await selectFolder(anvil, page, other)
  await message(page).fill('Unsent text')
  await page.getByRole('button', { name: 'Options for New workspace' }).click()
  await page.getByRole('button', { name: 'Rename', exact: true }).click()
  await page.getByRole('textbox', { name: 'Workspace name' }).fill('Later')
  await page.getByRole('textbox', { name: 'Workspace name' }).press('Enter')
  await page.getByRole('button', { name: 'Options for Later' }).click()
  await page.getByRole('button', { name: 'Lime', exact: true }).click()
  await expect(page.locator('.color').last()).toHaveCSS('background-color', 'rgb(126, 217, 0)')
  await page.keyboard.press('Escape')
  await page.locator('.sidebar-sessions .sidebar-text').nth(1).dblclick()
  await page.getByRole('textbox', { name: 'Session name' }).fill('Login bug')
  await page.getByRole('textbox', { name: 'Session name' }).press('Enter')
  await expect(titles(page)).toHaveText(['Hello', 'Login bug'])
  await titles(page).first().click()
  await expect(frontTab(page)).toHaveText('Hello')
  await page.locator('.sidebar-row > .arrow + .sidebar-name').last().click()
  await expect(titles(page)).toHaveText(['New session'])
  const before = await getState(page)

  const { page: after } = await restart()
  await expect(titles(after)).toHaveText(['New session'])
  expect(await getState(after)).toEqual(before)
  await expect(message(after)).toHaveValue('')
  await expect(after.getByRole('button', { name: other })).toBeVisible()
  await expect(after.locator('.sidebar-sessions .sidebar-text')).toHaveText(['Hello', 'Login bug', 'New session'])
  await expect(after.locator('.color').last()).toHaveCSS('background-color', 'rgb(126, 217, 0)')
  await after.locator('.sidebar-row > .arrow + .sidebar-name').first().click()
  await expect(titles(after)).toHaveText(['Hello', 'Login bug'])
  await expect(frontTab(after)).toHaveText('Hello')
  expect([claude.starts.length, second.starts.length]).toEqual([1, 1])
})

test('keeps each kind of item, closes the outputs and shows the end of the chat', async ({ anvil, page, claude, folder, restart }) => {
  await startConversation(anvil, page, claude, folder)
  claude.completeText('Some **bold** text')
  claude.startAction('bash', 'Bash', { command: 'ls' })
  claude.completeAction('bash', 'file.txt')
  claude.startAction('wrong', 'Bash', { command: 'wrong' })
  claude.failAction('wrong', 'Exit code 1')
  claude.askToRun('edit', 'Write', { file_path: 'a.txt', content: 'one\n' })
  await page.getByRole('button', { name: 'Allow' }).click()
  await expect.poll(() => claude.answers.length).toBe(1)
  claude.completeAction('edit', 'ok', { type: 'create', content: 'one\n', structuredPatch: [] })
  await expect(page.getByRole('button', { name: 'Allow' })).toHaveCount(0)
  claude.askToRun('denied', 'Bash', { command: 'rm a.txt' })
  await page.getByRole('button', { name: 'Deny' }).click()
  await expect.poll(() => claude.answers.length).toBe(2)
  claude.completeText('line\n\n'.repeat(80))
  claude.fail('API Error: overloaded')
  await expect(notices(page)).toHaveText('API Error: overloaded')
  await page.locator('.turn').click()
  await page.locator('.group').click()
  await page.locator('.action-line').first().click()
  await expect(page.locator('.action-box').filter({ hasText: 'file.txt' })).toBeVisible()
  const before = await getChats(page)
  expect(new Set(before[0].map(({ kind }) => kind)).size).toBe(6)

  const { page: after } = await restart()
  await expect(notices(after)).toHaveText('API Error: overloaded')
  expect(await getChats(after)).toEqual(before)
  await expect(after.locator('.action-box').filter({ hasText: 'file.txt' })).toBeHidden()
  await expect.poll(() =>
    visible(after, '.chat').evaluate((chat) => chat.scrollHeight - chat.scrollTop - chat.clientHeight)
  ).toBeLessThan(2)
  expect(await visible(after, '.chat').evaluate((chat) => chat.scrollTop)).toBeGreaterThan(0)
})

test('removes only the error that the user dismisses, also after a restart', async ({ anvil, page, claude, folder, restart }) => {
  await answerFirst(anvil, page, claude, folder)
  for (const error of ['You have reached your usage limit', 'API Error: overloaded']) {
    await sendPrompt(page, claude, 'Next')
    claude.fail(error)
    await expect(notices(page).last()).toHaveText(error)
  }
  const dismiss = notices(page).first().getByRole('button', { name: 'Dismiss' })
  await expect(dismiss.locator('svg')).toHaveCSS('stroke', 'rgb(180, 35, 24)')
  await dismiss.click()
  await expect(notices(page)).toHaveText(['API Error: overloaded'])
  await expect(prompts(page)).toHaveText(['Hello', 'Next', 'Next'])

  const { page: after } = await restart()
  await expect(notices(after)).toHaveText(['API Error: overloaded'])
  await expect(prompts(after)).toHaveText(['Hello', 'Next', 'Next'])
})

test('starts Claude Code only for the next prompt, and continues the conversation', async ({ anvil, page, claude, folder, restart }) => {
  await answerFirst(anvil, page, claude, folder)
  const { page: after } = await restart()
  await expect(prompts(after)).toHaveText(['Hello'])
  await expect(notices(after)).toHaveCount(0)
  expect(claude.starts).toHaveLength(1)
  await sendPrompt(after, claude, 'Next')
  expect(claude.starts).toHaveLength(2)
  expect(claude.starts[1].args.join(' ')).toMatch(resume('conversation-1'))
  expect(claude.starts[1].cwd).toBe(folder)
  claude.begin()
  claude.answer('Again')
  await expect(visible(after, '.answer')).toHaveText(['Hi', 'Again'])
  expect(texts(claude)).toEqual(['Hello', 'Next'])
})

test.describe('quit while Claude works', () => {
  test('keeps the partial text, closes the open items and shows a notice', async ({ anvil, page, claude, folder, restart }) => {
    await startConversation(anvil, page, claude, folder)
    claude.startAction('slow', 'Bash', { command: 'sleep 60' })
    claude.askToRun('ask', 'Bash', { command: 'rm a.txt' })
    await expect(page.getByRole('button', { name: 'Allow' })).toBeVisible()
    claude.openText()
    claude.addText('Partial')
    await expect(visible(page, '.answer')).toHaveText('Partial')
    await sendPrompt(page, claude, 'Not read')

    const { page: after } = await restart()
    await expect(infos(after)).toHaveText([quitNotice])
    await expect(notices(after)).toHaveCount(0)
    await expect(after.locator('.messages > :last-child')).toHaveText(quitNotice)
    await expect(infos(after)).toHaveCSS('color', 'rgb(91, 101, 112)')
    await expect(infos(after)).toHaveCSS('border-top-width', '0px')
    await expect(after.getByRole('button', { name: 'Allow' })).toHaveCount(0)
    await expect(working(after)).toHaveCount(0)
    const [items] = await getChats(after)
    expect(items.flatMap((item) => (item.kind === 'tool' ? item.state : []))).toEqual(['failed', 'failed'])
    expect(items.flatMap((item) => (item.kind === 'approval' ? item.answer : []))).toEqual(['closed'])
    await expect(visible(after, '.answer')).toHaveText(['Partial'])
    await expect(prompts(after)).toHaveText(['Hello', 'Not read'])
    await sendPrompt(after, claude, 'Next')
    expect(texts(claude)).toEqual(['Hello', 'Not read', 'Next'])
  })

  test('shows the notice only in the sessions that worked', async ({ anvil, page, claude, claudes, folder, restart }) => {
    await answerFirst(anvil, page, claude, folder)
    await startNext(page, claudes, 'Second')
    const { page: after } = await restart()
    await expect(infos(after)).toHaveText([quitNotice])
    await expect(notices(after)).toHaveCount(0)
    await titles(after).first().click()
    await expect(prompts(after)).toHaveText(['Hello'])
    await expect(infos(after)).toHaveCount(0)
  })
})

test('keeps completed messages and actions after a crash', async ({ anvil, page, claude, folder, launch }) => {
  await startConversation(anvil, page, claude, folder)
  claude.completeText('Complete')
  claude.startAction('bash', 'Bash', { command: 'ls' })
  claude.completeAction('bash', 'file.txt')
  await expect.poll(async () => (await getChats(page))[0].at(-1)).toMatchObject({ state: 'done' })
  const before = await getChats(page)
  const exited = once(anvil.process(), 'exit')
  process.kill(-anvil.process().pid!, 'SIGKILL')
  await exited
  const after = await (await launch()).firstWindow()
  await expect(visible(after, '.answer')).toHaveText('Complete')
  expect(await getChats(after)).toEqual(before)
  await sendPrompt(after, claude, 'Next')
  expect(claude.starts[1].args.join(' ')).toMatch(resume('conversation-1'))
})

test.describe('conversation that cannot continue', () => {
  for (const error of [lost, 'Failed to resume session']) {
    test(`asks after a restart, and then starts a new one: ${error}`, async ({ anvil, page, claude, claudes, folder, restart }) => {
      await answerFirst(anvil, page, claude, folder)
      const { page: after } = await restart()
      await expect(prompts(after)).toHaveText(['Hello'])
      await sendAndLose(after, claude, 'Next', error)
      await expect(question(after)).toContainText(
        'Claude Code cannot continue this conversation. A new conversation does not remember the earlier messages.'
      )
      await expect(message(after)).toHaveValue('Next')
      await expect(message(after)).not.toBeEditable()
      await expect(after.getByRole('button', { name: 'Send' })).toBeDisabled()
      await message(after).press('Enter')
      await expect(prompts(after)).toHaveText(['Hello'])
      await expect(notices(after)).toHaveCount(0)
      await expect(working(after)).toHaveCount(0)
      expect(claude.starts).toHaveLength(2)

      const second = new FakeClaude('conversation-2')
      claudes.push(second)
      await startNew(after).click()
      await expect.poll(() => texts(second)).toEqual(['Next'])
      expect(second.starts[0].args.join(' ')).not.toContain('--resume')
      second.begin()
      second.answer('New answer')
      await expect(question(after)).toHaveCount(0)
      await expect(message(after)).toHaveValue('')
      await expect(message(after)).toBeFocused()
      const chat = ['Hello', 'Hi', newNotice, 'Next', 'New answer']
      await expect(after.locator('.messages > *')).toHaveText(chat)
      await expect(infos(after)).toHaveText([newNotice])
      await expect(notices(after)).toHaveCount(0)

      const { page: last } = await restart()
      await expect(last.locator('.messages > *')).toHaveText(chat)
      await sendPrompt(last, second, 'Later')
      expect(second.starts[1].args.join(' ')).toMatch(resume('conversation-2'))
    })
  }

  test.describe('while Anvil is open', () => {
    test.beforeEach(async ({ anvil, page, claude, folder }) => {
      await startConversation(anvil, page, claude, folder)
      claude.exit(3)
      await expect(notices(page)).toHaveCount(1)
    })

    test('keeps the text after Cancel, and the next Send asks again', async ({ page, claude }) => {
      await sendAndLose(page, claude, 'Next')
      await cancel(page).click()
      await expect(question(page)).toHaveCount(0)
      await expect(message(page)).toHaveValue('Next')
      await expect(message(page)).toBeEditable()
      await expect(message(page)).toBeFocused()
      await expect(prompts(page)).toHaveText(['Hello'])
      await sendAndLose(page, claude, 'Changed')
      await expect(message(page)).toHaveValue('Changed')
      expect(claude.starts[2].args.join(' ')).toMatch(resume('conversation-1'))
    })

    test('takes back all unread prompts and keeps a draft after them', async ({ page, claude }) => {
      await sendPrompt(page, claude, 'One')
      await sendPrompt(page, claude, 'Two')
      await message(page).fill('Draft')
      claude.failToContinue(lost)
      await expect(question(page)).toBeVisible()
      await expect(message(page)).toHaveValue('One\n\nTwo')
      await expect(prompts(page)).toHaveText(['Hello'])
      await cancel(page).click()
      await expect(message(page)).toHaveValue('One\n\nTwo\n\nDraft')
    })

    test('keeps a draft in the prompt box after the new conversation starts', async ({ page, claude }) => {
      await sendPrompt(page, claude, 'Next')
      await message(page).fill('Draft')
      claude.failToContinue(lost)
      await startNew(page).click()
      await expect.poll(() => texts(claude)).toEqual(['Hello', 'Next', 'Next'])
      await expect(message(page)).toHaveValue('Draft')
    })

    test('keeps the question after a reload', async ({ page, claude }) => {
      await sendAndLose(page, claude, 'Next')
      await page.reload()
      await expect(question(page)).toBeVisible()
      await expect(message(page)).toHaveValue('Next')
      await expect(prompts(page)).toHaveText(['Hello'])
    })

    test('does not put the prompt back in the chat when the question arrives during a reload', async ({ anvil, page, claude }) => {
      await sendPrompt(page, claude, 'Next')
      const [items] = await getChats(page)
      expect(items.at(-1)).toMatchObject({ text: 'Next' })
      await anvil.evaluate(({ ipcMain }, items) => {
        ipcMain.removeHandler('session.load')
        ipcMain.handle('session.load', () =>
          new Promise((resolve) => ipcMain.once('test.finish', () => resolve(items)))
        )
      }, items)
      await page.reload()
      await expect
        .poll(() => anvil.evaluate(({ ipcMain }) => ipcMain.listenerCount('test.finish')))
        .toBe(1)
      claude.failToContinue(lost)
      await expect(question(page)).toBeVisible()
      await anvil.evaluate(({ ipcMain }) => ipcMain.emit('test.finish'))
      await expect(message(page)).toHaveValue('Next')
      await page.waitForTimeout(300)
      await expect(prompts(page)).toHaveText(['Hello'])
    })

    test('loses the question and its text when Anvil quits', async ({ page, claude, restart }) => {
      await sendAndLose(page, claude, 'Next')
      const { page: after } = await restart()
      await expect(prompts(after)).toHaveText(['Hello'])
      await expect(question(after)).toHaveCount(0)
      await expect(message(after)).toHaveValue('')
      await expect(notices(after)).toHaveCount(1)
      await expect(infos(after)).toHaveCount(0)
    })

    test('does not stop the other sessions', async ({ page, claude, claudes }) => {
      const second = await startNext(page, claudes, 'Second')
      claudes.push(claude)
      await titles(page).first().click()
      await expect(frontTab(page)).toHaveText('Hello')
      await sendAndLose(page, claude, 'Next')
      second.answer('Still here')
      await titles(page).last().click()
      await expect(visible(page, '.answer')).toHaveText('Still here')
      await expect(question(page)).toHaveCount(0)
    })

    test('shows a notice and stays connected after a different error', async ({ page, claude }) => {
      await sendPrompt(page, claude, 'Next')
      claude.failToContinue('No network')
      await expect(notices(page).filter({ hasText: 'No network' }).first()).toBeVisible()
      await expect(working(page)).toHaveCount(0)
      await expect(question(page)).toHaveCount(0)
      await expect(prompts(page)).toHaveText(['Hello', 'Next'])
      await sendPrompt(page, claude, 'Again')
      expect(claude.starts[2].args.join(' ')).toMatch(resume('conversation-1'))
    })
  })

  test('starts one without a question when there was none', async ({ anvil, page, claude, folder }) => {
    await selectFolder(anvil, page, folder)
    await sendPrompt(page, claude, 'Hello')
    claude.exit(1)
    await expect(notices(page)).toHaveCount(1)
    await sendPrompt(page, claude, 'Again')
    expect(claude.starts[1].args.join(' ')).not.toContain('--resume')
    await expect(question(page)).toHaveCount(0)
  })
})

test.describe('close', () => {
  test('deletes the chat of a session from all files', async ({ anvil, page, claude, claudes, folder, dataFolder, launch }) => {
    await answerFirst(anvil, page, claude, folder)
    const second = await startNext(page, claudes, 'SecretPrompt')
    second.completeText(`SecretAnswer ${'long '.repeat(5000)}`)
    await expect(visible(page, '.answer')).toContainText('SecretAnswer')
    const saved = await readAll(dataFolder)
    expect([saved.includes('SecretPrompt'), saved.includes('SecretAnswer')]).toEqual([true, true])
    await page.keyboard.press('Meta+w')
    await confirmClose(page)
    await expect(titles(page)).toHaveText(['Hello'])
    await expect.poll(() => isRunning(second.starts[0].pid)).toBe(false)
    await quitForShutdown(anvil)
    const left = await readAll(dataFolder)
    expect([left.includes('SecretPrompt'), left.includes('SecretAnswer')]).toEqual([false, false])
    expect(left.includes('Hello')).toBe(true)
    const after = await (await launch()).firstWindow()
    await expect(titles(after)).toHaveText(['Hello'])
  })

  test('deletes all chats of a workspace from all files', async ({ anvil, page, claude, claudes, folder, dataFolder, launch }) => {
    await selectFolder(anvil, page, folder)
    await sendPrompt(page, claude, 'SecretOne')
    claude.begin()
    await startNext(page, claudes, 'SecretTwo')
    await page.locator('.options').click()
    await page.getByRole('button', { name: 'Close', exact: true }).click()
    await confirmClose(page)
    await expect(titles(page)).toHaveText(['New session'])
    await anvil.close()
    const left = await readAll(dataFolder)
    expect([left.includes('SecretOne'), left.includes('SecretTwo')]).toEqual([false, false])
    const after = await (await launch()).firstWindow()
    await expect(titles(after)).toHaveText(['New session'])
  })
})

test('shows the reason and the file, and quits, when it cannot read the saved data', async ({ dataFolder }) => {
  const file = databaseFile(dataFolder)
  const damaged = 'damaged '.repeat(1000)
  await writeFile(file, damaged)
  const errors = await startAndQuit(dataFolder)
  expect(errors).toContain(`Anvil cannot read its saved data\nfile is not a database\n\n${file}`)
  expect(await readFile(file, 'utf8')).toBe(damaged)
  expect((await readdir(dataFolder)).filter((name) => name.includes('.db'))).toEqual(['anvil-dev.db'])
})

test('shows one message when it cannot save, and Claude continues', async ({ anvil, page, claude, folder, dataFolder }) => {
  await answerFirst(anvil, page, claude, folder)
  const other = new DatabaseSync(databaseFile(dataFolder))
  const error = page.locator('.save-error')
  try {
    other.exec('BEGIN EXCLUSIVE')
    await sendPrompt(page, claude, 'Next')
    await expect(error).toHaveText(
      'Anvil cannot save your chats: database is locked. New messages can be lost when Anvil quits.'
    )
    await expect(error).toBeInViewport({ ratio: 1 })
    claude.answer('Not saved')
    await expect(visible(page, '.answer')).toHaveText(['Hi', 'Not saved'])
  } finally {
    other.close()
  }
  await sendPrompt(page, claude, 'Last')
  claude.answer('Saved')
  await expect(visible(page, '.answer')).toHaveText(['Hi', 'Not saved', 'Saved'])
  await expect(error).toHaveCount(1)
  await page.reload()
  await expect(error).toHaveCount(1)
})

test.describe('after failed saves', () => {
  test.beforeEach(({ anvil, page, claude, folder }) => answerFirst(anvil, page, claude, folder))

  test('starts with the saved sessions when a session was never saved', async ({ anvil, page, claudes, dataFolder, launch }) => {
    const other = new DatabaseSync(databaseFile(dataFolder), { timeout: 5000 })
    other.exec("CREATE TRIGGER fail BEFORE INSERT ON session BEGIN SELECT RAISE(ABORT, 'Disk full'); END")
    await startNext(page, claudes, 'Second')
    await expect(page.locator('.save-error')).toContainText('Disk full')
    await quitForShutdown(anvil)
    expect(other.prepare('SELECT count(*) AS count FROM item WHERE sessionId NOT IN (SELECT id FROM session)').get()!.count)
      .toBeGreaterThan(0)
    other.exec('DROP TRIGGER fail')
    other.close()
    const after = await (await launch()).firstWindow()
    await expect(titles(after)).toHaveText(['Hello'])
    await expect(visible(after, '.answer')).toHaveText('Hi')
  })

  test('saves the full chat in its order when Anvil quits', async ({ page, claude, dataFolder, restart }) => {
    await sendPrompt(page, claude, 'Next')
    claude.askToRun('ask', 'Bash', { command: 'ls' })
    await expect(page.getByRole('button', { name: 'Allow' })).toBeVisible()
    const other = new DatabaseSync(databaseFile(dataFolder), { timeout: 5000 })
    other.exec('BEGIN EXCLUSIVE')
    await page.getByRole('button', { name: 'Allow' }).click()
    await expect.poll(() => claude.answers.length).toBe(1)
    claude.completeAction('ask', 'file.txt')
    claude.completeText('Not saved')
    await expect(visible(page, '.answer')).toHaveText(['Hi', 'Not saved'])
    other.close()
    claude.answer('Saved')
    await expect(visible(page, '.answer')).toHaveText(['Hi', 'Not saved', 'Saved'])
    await expect(working(page)).toHaveCount(0)
    const before = await getChats(page)
    const { page: after } = await restart()
    await expect(visible(after, '.answer')).toHaveText(['Hi', 'Not saved', 'Saved'])
    await expect(after.getByRole('button', { name: 'Allow' })).toHaveCount(0)
    expect(await getChats(after)).toEqual(before)
  })

  test('does not bring back a closed session', async ({ page, claudes, dataFolder, restart }) => {
    const second = await startNext(page, claudes, 'Second')
    second.answer('Done')
    await expect(working(page)).toHaveCount(0)
    const other = new DatabaseSync(databaseFile(dataFolder), { timeout: 5000 })
    other.exec('BEGIN EXCLUSIVE')
    await page.keyboard.press('Meta+w')
    await expect(titles(page)).toHaveText(['Hello'])
    await expect(page.locator('.save-error')).toBeVisible()
    other.close()
    const { page: after } = await restart()
    await expect(titles(after)).toHaveText(['Hello'])
    expect((await readAll(dataFolder)).includes('Second')).toBe(false)
  })
})

test('draws a chat only after its session was in front', async ({ anvil, page, claude, claudes, folder, restart }) => {
  await answerFirst(anvil, page, claude, folder)
  const second = await startNext(page, claudes, 'Second')
  second.answer('Done')
  await expect(working(page)).toHaveCount(0)
  const { page: after } = await restart()
  await expect(visible(after, '.answer')).toHaveText('Done')
  await expect(after.locator('.chat')).toHaveCount(1)
  await titles(after).first().click()
  await expect(visible(after, '.answer')).toHaveText('Hi')
  await expect(after.locator('.chat')).toHaveCount(2)
})

test('a development copy does not use the data of the installed Anvil', async ({ dataFolder, launch }) => {
  const installed = join(dataFolder, 'anvil.db')
  await writeFile(installed, 'data of the installed Anvil')
  const anvil = await launch()
  await chooseInFolderWindow(anvil, [dataFolder])
  const page = await anvil.firstWindow()
  await page.getByRole('button', { name: 'Select a folder' }).click()
  await expect(page.getByRole('button', { name: dataFolder })).toBeVisible()
  await anvil.close()
  expect(await readFile(installed, 'utf8')).toBe('data of the installed Anvil')
  expect(await readdir(dataFolder)).toContain('anvil-dev.db')
})

test('gives a workspace from an older version the new shade of its color', async ({ anvil, page, claude, folder, dataFolder, launch }) => {
  await answerFirst(anvil, page, claude, folder)
  await anvil.close()
  const database = new DatabaseSync(databaseFile(dataFolder))
  database.exec("UPDATE workspace SET color = '#a03a7e'")
  database.close()
  const after = await (await launch()).firstWindow()
  await expect(after.locator('.color')).toHaveCSS('background-color', 'rgb(255, 46, 147)')
})
