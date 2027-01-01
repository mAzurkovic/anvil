import type { Page } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, sendPrompt, startConversation, test } from './anvil'

const request = (page: Page) => page.locator('.approval')
const title = (page: Page) => request(page).locator('.approval-title')
const box = (page: Page) => request(page).locator('.action-box')
const changedLines = (page: Page) => box(page).locator('div')
const allow = (page: Page) => request(page).getByRole('button', { name: 'Allow' })
const deny = (page: Page) => request(page).getByRole('button', { name: 'Deny' })
const working = (page: Page) => page.getByRole('status')
const actionLine = (page: Page) => page.locator('.action-line').last()

const DENIED = 'The user denied this action.'

test.beforeEach(({ anvil, page, claude, folder }) => startConversation(anvil, page, claude, folder))

test.describe('request', () => {
  test('to run a command shows the full command', async ({ page, claude }) => {
    const command = `npm test -- ${'long '.repeat(100)}&&\n  npm run lint`
    claude.askToRun('a', 'Bash', { command, description: 'Tests' })
    await expect(title(page)).toHaveText('Run this command?')
    expect(await box(page).textContent()).toBe(command)
  })
})

test.describe('request to change a file', () => {
  const cases: {
    name: string
    before?: string
    tool?: string
    input: object
    lines: string[]
  }[] = [
    {
      name: 'shows only the lines that change',
      before: 'a\r\nold\r\nb\r\n',
      input: { old_string: 'a\nold', new_string: 'a\n$& new' },
      lines: ['-old', '+$& new']
    },
    {
      name: 'shows every place',
      before: 'x = 1\nkeep\nx = 1\n',
      input: { old_string: 'x = 1', new_string: 'x = 2', replace_all: true },
      lines: ['-x = 1', '+x = 2', '-x = 1', '+x = 2']
    },
    {
      name: 'removes the line end of a deleted line',
      before: 'a\nb\nc\n',
      input: { old_string: 'b', new_string: '' },
      lines: ['-b']
    },
    {
      name: 'shows the given text when the old text is not in the file',
      before: 'a\n',
      input: { old_string: 'missing', new_string: 'new\ntext' },
      lines: ['-missing', '+new', '+text']
    },
    {
      name: 'shows all lines of a new file',
      tool: 'Write',
      input: { content: 'one\n\n  two' },
      lines: ['+one', '+', '+  two']
    },
    {
      name: 'shows the difference when it overwrites a file',
      before: 'one\ntwo\n',
      tool: 'Write',
      input: { content: 'one\nthree\n' },
      lines: ['-two', '+three']
    }
  ]

  for (const { name, before, tool = 'Edit', input, lines } of cases) {
    test(name, async ({ page, claude, folder }) => {
      await mkdir(join(folder, 'src'))
      const file_path = join(folder, 'src/a.ts')
      if (before !== undefined) await writeFile(file_path, before)
      claude.askToRun('a', tool, { file_path, ...input })
      await expect(title(page)).toHaveText('Edit src/a.ts?')
      expect(await changedLines(page).allTextContents()).toEqual(lines)
    })
  }
})

test.describe('answer', () => {
  test('Allow runs the action, and Claude gets no answer before it', async ({ page, claude }) => {
    claude.askToRun('a', 'Bash', { command: 'npm test' })
    await expect(request(page)).toBeVisible()
    await expect(page.locator('.action')).toHaveCount(0)
    await expect(working(page)).toHaveCount(0)
    await page.waitForTimeout(300)
    expect(claude.answers).toEqual([])
    await allow(page).click()
    await expect.poll(() => claude.answers).toEqual([{ id: 'a', behavior: 'allow', message: undefined }])
    await expect(request(page)).toHaveCount(0)
    await expect(actionLine(page)).toHaveText('Bashnpm testrunning')
    await expect(working(page)).toHaveText(/\d+s$/)
    claude.completeAction('a', 'passed')
    await expect(actionLine(page)).toHaveText('Bashnpm testdone')
  })

  test('Deny shows the action as denied with no reason, and the turn continues', async ({ page, claude }) => {
    claude.askToRun('a', 'Edit', { file_path: '/a.ts', old_string: 'a', new_string: 'b' })
    await deny(page).click()
    await expect.poll(() => claude.answers).toEqual([{ id: 'a', behavior: 'deny', message: DENIED }])
    claude.failAction('a', DENIED)
    claude.completeText('Something else')
    await expect(page.locator('.answer')).toHaveText('Something else')
    await expect(page.locator('.action')).toHaveText('Edit/a.tsdenied')
    await expect(working(page)).toHaveText(/\d+s$/)
  })

  test('goes to the correct request when two are open', async ({ page, claude }) => {
    claude.askToRun('a', 'Bash', { command: 'first' })
    claude.askToRun('b', 'Bash', { command: 'second' })
    await expect(box(page)).toHaveText(['first', 'second'])
    await deny(page).last().click()
    await expect(box(page)).toHaveText(['first'])
    await expect(working(page)).toHaveCount(0)
    expect(claude.answers.map(({ id, behavior }) => [id, behavior])).toEqual([['b', 'deny']])
    await allow(page).click()
    await expect(working(page)).toHaveText(/\d+s$/)
    await expect.poll(() => claude.answers.map(({ id, behavior }) => [id, behavior])).toEqual([['b', 'deny'], ['a', 'allow']])
  })

  test('is given once by a double click, which does not answer the next request', async ({ page, claude }) => {
    claude.askToRun('a', 'Bash', { command: 'first' })
    claude.askToRun('b', 'Bash', { command: 'second' })
    await expect(request(page)).toHaveCount(2)
    const { x, y } = (await allow(page).first().boundingBox())!
    await page.mouse.move(x + 5, y + 5)
    await page.mouse.down()
    await page.mouse.up()
    await expect(box(page)).toHaveText(['second'])
    await page.mouse.down({ clickCount: 2 })
    await page.mouse.up({ clickCount: 2 })
    await page.waitForTimeout(300)
    await expect(box(page)).toHaveText(['second'])
    expect(claude.answers).toHaveLength(1)
  })
})

test.describe('request that closes without an answer', () => {
  test('goes away when the user stops the turn', async ({ page, claude }) => {
    claude.askToRun('a', 'Bash', { command: 'ls' })
    await expect(request(page)).toBeVisible()
    await page.getByRole('button', { name: 'Stop' }).click()
    await expect.poll(() => claude.promptsBeforeStop).toEqual([1])
    claude.withdrawApproval('a')
    claude.endStopped()
    await expect(request(page)).toHaveCount(0)
    await expect(working(page)).toHaveCount(0)
    await page.locator('.turn').click()
    await expect(actionLine(page)).toHaveText('Bashlsfailed')
    await expect(page.getByRole('alert')).toHaveCount(0)
    expect(claude.answers.filter(({ behavior }) => behavior === 'allow')).toEqual([])
    await sendPrompt(page, claude, 'Again')
    await expect(working(page)).toHaveText(/\d+s$/)
  })

  test('goes away when Claude Code stops, and the conversation continues', async ({ page, claude }) => {
    claude.askToRun('a', 'Bash', { command: 'ls' })
    await expect(request(page)).toBeVisible()
    claude.exit(1)
    await expect(request(page)).toHaveCount(0)
    await expect(page.getByRole('alert')).toBeVisible()
    expect(claude.answers).toEqual([])
    await sendPrompt(page, claude, 'Again')
    await expect(working(page)).toHaveText(/\d+s$/)
  })
})

test('an open request stays after a reload and can be answered', async ({ page, claude }) => {
  claude.askToRun('a', 'Bash', { command: 'ls' }, 'Because')
  await expect(request(page)).toBeVisible()
  await page.reload()
  await expect(request(page)).toHaveText(/Run this command\?lsBecause/)
  await expect(page.locator('.action')).toHaveCount(0)
  await allow(page).click()
  await expect.poll(() => claude.answers.length).toBe(1)
})
