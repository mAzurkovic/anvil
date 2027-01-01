import type { Page } from '@playwright/test'
import { join } from 'node:path'
import { expect, sendPrompt, startConversation, test, type FakeClaude } from './anvil'

const action = (page: Page) => page.locator('.action').last()
const line = (page: Page) => action(page).locator('.action-line')
const parts = (page: Page) => line(page).locator('span')
const box = (page: Page) => action(page).locator('.action-box')
const changedLines = (page: Page) => box(page).locator('div')

const patch = (...hunks: string[][]) => ({ structuredPatch: hunks.map((lines) => ({ lines })) })

test.beforeEach(({ anvil, page, claude, folder }) => startConversation(anvil, page, claude, folder))

test('shows an action in the sequence of the work, first as running and then with its result', async ({ page, claude, folder }) => {
  claude.completeText('Before')
  claude.startAction('a', 'Read', { file_path: join(folder, 'src/tokens.ts') })
  await expect(parts(page)).toHaveText(['Read', 'src/tokens.ts', 'running'])
  await line(page).click()
  await expect(box(page)).toHaveCount(0)
  claude.completeAction('a', '1\tone', { type: 'text', file: { numLines: 142 } })
  await expect(parts(page)).toHaveText(['Read', 'src/tokens.ts', '142 lines'])
  claude.answer('After')
  await expect(page.locator('.messages > *')).toHaveText(['Hello', /^Worked for/, 'After'])
  await page.locator('.turn').click()
  await expect(page.locator('.messages > *')).toHaveText(['Hello', /^Worked for/, 'Before', /^Read/, 'After'])
})

test('completes the correct action when actions run at the same time', async ({ page, claude }) => {
  claude.startAction('a', 'Grep', { pattern: 'first' })
  claude.startAction('b', 'Glob', { pattern: '**/*.ts' })
  claude.completeAction('b', 'src/app.ts')
  await expect(group(page)).toHaveText('Searched 2 timesGrep first')
  await group(page).click()
  await expect(page.locator('.action-line')).toHaveText(['Grepfirstrunning', 'Glob**/*.tsdone'])
  claude.completeAction('a', 'No files found')
  await expect(group(page)).toHaveText('Searched 2 times')
  await expect(page.locator('.action .action-line')).toHaveText(['Grepfirstdone', 'Glob**/*.tsdone'])
})

test('shows the changed lines of an edit in place of the output', async ({ page, claude, folder }) => {
  claude.startAction('a', 'Edit', { file_path: join(folder, 'a.ts') })
  claude.completeAction('a', 'The file has been updated.', patch([' const a = 1', '-  old()', '+  <b>new()</b>'], ['+end']))
  await expect(parts(page)).toHaveText(['Edit', 'a.ts', 'done'])
  await expect(box(page)).toBeVisible()
  expect(await changedLines(page).allTextContents()).toEqual([' const a = 1', '-  old()', '+  <b>new()</b>', '+end'])
  await expect(changedLines(page).nth(1)).toHaveCSS('color', 'rgb(180, 35, 24)')
  await expect(changedLines(page).nth(2)).toHaveCSS('color', 'rgb(26, 116, 52)')
  await expect(changedLines(page).first()).toHaveCSS('color', 'rgb(43, 46, 52)')
  await expect(action(page)).not.toContainText('The file has been updated.')
  await line(page).click()
  await expect(box(page)).toBeVisible()
})

test('shows a running action as failed when the turn ends or Claude Code stops', async ({ page, claude }) => {
  claude.startAction('a', 'Bash', { command: 'sleep 1' })
  claude.end()
  await page.locator('.turn').click()
  await expect(parts(page)).toHaveText(['Bash', 'sleep 1', 'failed'])
  await expect(box(page)).toHaveCount(0)
  await sendPrompt(page, claude, 'Again')
  claude.startAction('b', 'Bash', { command: 'sleep 2' })
  await expect(parts(page)).toHaveText(['Bash', 'sleep 2', 'running'])
  claude.exit(1)
  await expect(page.locator('.turn')).toHaveCount(2)
  await page.locator('.turn').last().click()
  await expect(parts(page)).toHaveText(['Bash', 'sleep 2', 'failed'])
  await expect(page.getByRole('alert')).toBeVisible()
})

const group = (page: Page) => page.locator('.group')
const rows = (page: Page) => page.locator('.messages > :not(.prompt)')

function read(claude: FakeClaude, id: string, file_path: string) {
  claude.startAction(id, 'Read', { file_path })
  claude.completeAction(id, '', { type: 'text', file: { numLines: 2 } })
}

function search(claude: FakeClaude, id: string, name = 'Grep') {
  claude.startAction(id, name, { pattern: id })
  claude.completeAction(id, '')
}

test.describe('actions in a row', () => {
  test('show as one line with their counts, and open and close with a click', async ({ page, claude }) => {
    search(claude, 'first')
    await expect(rows(page)).toHaveText(['Grepfirstdone'])
    read(claude, 'a', '/a.ts')
    await expect(rows(page)).toHaveText(['Read 1 file, searched 1 time'])
    read(claude, 'b', '/b.ts')
    read(claude, 'again', '/a.ts')
    search(claude, 'second', 'Glob')
    await expect(rows(page)).toHaveText(['Read 2 files, searched 2 times'])
    await group(page).click()
    await expect(rows(page)).toHaveText([
      'Read 2 files, searched 2 times', 'Grepfirstdone', 'Read/a.ts2 lines', 'Read/b.ts2 lines',
      'Read/a.ts2 lines', 'Globseconddone'
    ])
    await group(page).press('Enter')
    await expect(rows(page)).toHaveCount(1)
  })

  test('show an action that waits for an approval only after the answer', async ({ page, claude }) => {
    search(claude, 'a')
    claude.askToRun('fetch', 'WebFetch', { url: 'https://example.com' })
    search(claude, 'b')
    await expect(group(page)).toHaveText('Searched 2 times')
    await page.getByRole('button', { name: 'Allow', exact: true }).click()
    await expect(group(page)).toHaveText('Searched 2 times, used WebFetch 1 timeWebFetch')
    await group(page).click()
    await expect(page.locator('.action')).toHaveText(['Grepadone', 'WebFetchrunning', 'Grepbdone'])
  })
})

test.describe('finished turn', () => {
  const turn = (page: Page) => page.locator('.turn')

  test('shows only its answer, and all of its work after a click', async ({ page, claude }) => {
    claude.completeText('Before')
    search(claude, 'a')
    search(claude, 'b')
    claude.answer('Answer')
    await expect(rows(page)).toHaveText([/^Worked for \d+s\d\d:\d\d$/, 'Answer'])
    await turn(page).click()
    await expect(rows(page)).toHaveText([/^Worked/, 'Before', 'Searched 2 times', 'Answer'])
    await group(page).click()
    await group(page).click()
    await expect(rows(page)).toHaveCount(4)
    await group(page).click()
    await turn(page).click()
    await expect(rows(page)).toHaveCount(2)
    await page.reload()
    await expect(rows(page)).toHaveText([/^Worked/, 'Answer'])
  })
})
