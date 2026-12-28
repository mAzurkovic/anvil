import type { Page } from '@playwright/test'
import { join } from 'node:path'
import { expect, sendPrompt, startConversation, test } from './anvil'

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
  await expect(page.locator('.messages > *')).toHaveText(['Hello', 'Before', /^Read/, 'After'])
})

test('completes the correct action when actions run at the same time', async ({ page, claude }) => {
  claude.startAction('a', 'Grep', { pattern: 'first' })
  claude.startAction('b', 'Glob', { pattern: '**/*.ts' })
  claude.completeAction('b', 'src/app.ts')
  await expect(page.locator('.action-line')).toHaveText(['Grepfirstrunning', 'Glob**/*.tsdone'])
  claude.completeAction('a', 'No files found')
  await expect(page.locator('.action-line')).toHaveText(['Grepfirstdone', 'Glob**/*.tsdone'])
})

test('shows what each tool acts on, and only the name of another tool', async ({ page, claude, folder }) => {
  const command = `npm test -- ${'long '.repeat(60)}&&\nnpm run lint`
  const actions: [string, object, string[]][] = [
    ['Read', { file_path: '/etc/hosts' }, ['/etc/hosts']],
    ['Read', { file_path: `${folder}-other/a.ts` }, [`${folder}-other/a.ts`]],
    ['Read', { file_path: 'src/a.ts' }, ['src/a.ts']],
    ['NotebookEdit', { notebook_path: join(folder, 'a.ipynb') }, ['a.ipynb']],
    ['WebSearch', { query: 'electron' }, ['electron']],
    ['Bash', { command }, [command]],
    ['Other', { command: 'hidden', file_path: '/hidden' }, []]
  ]
  for (const [index, [name, input, summary]] of actions.entries()) {
    claude.startAction(String(index), name, input)
    await expect(page.locator('.action')).toHaveCount(index + 1)
    expect(await parts(page).allTextContents()).toEqual([name, ...summary, 'running'])
  }
})

test('shows one line, and done for a read with no line count', async ({ page, claude }) => {
  claude.startAction('a', 'Read', { file_path: '/a.txt' })
  claude.completeAction('a', '1\tone', { type: 'text', file: { numLines: 1 } })
  await expect(parts(page).last()).toHaveText('1 line')
  claude.startAction('b', 'Read', { file_path: '/b.png' })
  claude.completeAction('b', [{ type: 'image', source: {} }], { type: 'image', file: {} })
  await expect(parts(page)).toHaveText(['Read', '/b.png', 'done'])
  await line(page).click()
  await expect(box(page)).toHaveCount(0)
})

test('opens and closes the output by mouse and keyboard, and closes it after a reload', async ({ page, claude }) => {
  claude.startAction('a', 'Bash', { command: 'npm test' })
  claude.completeAction('a', [{ type: 'text', text: 'one' }, { type: 'text', text: '  two' }])
  await expect(parts(page).last()).toHaveText('done')
  await expect(box(page)).toBeHidden()
  await line(page).click()
  await expect(box(page)).toBeVisible()
  expect(await box(page).textContent()).toBe('one\n  two')
  await line(page).press('Enter')
  await expect(box(page)).toBeHidden()
  await line(page).press('Enter')
  await expect(box(page)).toBeVisible()
  await page.reload()
  await expect(parts(page)).toHaveText(['Bash', 'npm test', 'done'])
  await expect(box(page)).toBeHidden()
})

test('shows output as plain text in a box that scrolls', async ({ page, claude }) => {
  const output = `<b>bold</b> **stars** https://example.com ![x](https://example.com/x.png)${' long'.repeat(200)}\n${'line\n'.repeat(100)}`
  claude.startAction('a', 'Bash', { command: 'cat a' })
  claude.completeAction('a', output)
  await line(page).click()
  expect(await box(page).textContent()).toBe(output)
  await expect(box(page).locator('b, strong, a, img')).toHaveCount(0)
  expect((await box(page).boundingBox())!.height).toBe(320)
  await box(page).evaluate((element) => element.scrollTo(200, 200))
  expect(await box(page).evaluate((element) => [element.scrollLeft, element.scrollTop])).toEqual([200, 200])
  expect(await page.locator('.chat').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
})

test('keeps an opened output in its position when the next action starts', async ({ page, claude }) => {
  claude.completeText('line\n\n'.repeat(60))
  claude.startAction('a', 'Bash', { command: 'npm test' })
  claude.completeAction('a', 'line\n'.repeat(100))
  await expect(parts(page).last()).toHaveText('done')
  await line(page).click()
  await expect(box(page)).toBeVisible()
  const scrollTop = () => page.locator('.chat').evaluate((element) => element.scrollTop)
  const top = await scrollTop()
  expect(top).toBeGreaterThan(0)
  claude.startAction('b', 'Bash', { command: 'npm run lint' })
  await expect(parts(page).last()).toHaveText('running')
  expect(await scrollTop()).toBe(top)
})

test('shows the reason of a failed or refused action without a click', async ({ page, claude }) => {
  claude.startAction('a', 'Bash', { command: 'npm run lint' })
  claude.failAction('a', 'Exit code 1\nsrc/app.ts: unexpected token')
  await expect(parts(page).last()).toHaveText('failed')
  await expect(box(page)).toBeVisible()
  await line(page).click()
  await expect(box(page)).toHaveText('Exit code 1\nsrc/app.ts: unexpected token')
  await expect(box(page)).toBeVisible()

  claude.startAction('b', 'Edit', { file_path: '/a.ts' })
  claude.failAction('b', '<tool_use_error>File has not been read yet.</tool_use_error>')
  await expect(parts(page)).toHaveText(['Edit', '/a.ts', 'failed'])
  await expect(box(page)).toHaveText('File has not been read yet.')

  claude.startAction('c', 'Bash', { command: 'false' })
  claude.failAction('c', '')
  await expect(parts(page)).toHaveText(['Bash', 'false', 'failed'])
  await expect(box(page)).toHaveCount(0)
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

test('shows all lines of a new file as added, and the changed lines of a file that existed', async ({ page, claude }) => {
  claude.startAction('a', 'Write', { file_path: '/a.ts' })
  claude.completeAction('a', 'Created', { type: 'create', content: 'one\n\n  two\n', ...patch() })
  await expect(changedLines(page)).toHaveCount(3)
  expect(await changedLines(page).allTextContents()).toEqual(['+one', '+', '+  two'])
  const heights = await changedLines(page).evaluateAll((lines) => lines.map((line) => line.clientHeight))
  expect(new Set(heights).size).toBe(1)

  claude.startAction('b', 'Write', { file_path: '/b.ts' })
  claude.completeAction('b', 'Updated', { type: 'update', content: 'new', ...patch(['-old', '+new']) })
  await expect(changedLines(page)).toHaveText(['-old', '+new'])
})

test('opens the output of a file change that has no changed lines', async ({ page, claude }) => {
  const results = [
    undefined,
    { type: 'create', content: '', ...patch() },
    { type: 'update', content: 'a', ...patch() },
    { structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1 }] }
  ]
  for (const [index, result] of results.entries()) {
    claude.startAction(String(index), 'Write', { file_path: `/${index}.ts` })
    claude.completeAction(String(index), 'Written', result)
    await expect(parts(page)).toHaveText(['Write', `/${index}.ts`, 'done'])
    await expect(box(page)).toBeHidden()
    await line(page).click()
    await expect(box(page)).toHaveText('Written')
  }
})

test('shows a running action as failed when the turn ends or Claude Code stops', async ({ page, claude }) => {
  claude.startAction('a', 'Bash', { command: 'sleep 1' })
  claude.end()
  await expect(parts(page)).toHaveText(['Bash', 'sleep 1', 'failed'])
  await expect(box(page)).toHaveCount(0)
  await sendPrompt(page, claude, 'Again')
  claude.startAction('b', 'Bash', { command: 'sleep 2' })
  await expect(parts(page)).toHaveText(['Bash', 'sleep 2', 'running'])
  claude.exit(1)
  await expect(parts(page)).toHaveText(['Bash', 'sleep 2', 'failed'])
  await expect(page.getByRole('alert')).toBeVisible()
})
