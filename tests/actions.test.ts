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
    if (index === 1) await group(page).click()
    await expect(page.locator('.action')).toHaveCount(index + 1)
    expect(await parts(page).allTextContents()).toEqual([name, ...summary, 'running'])
  }
})

test('shows one line, and done for a read with no line count', async ({ page, claude }) => {
  claude.startAction('a', 'Read', { file_path: '/a.txt' })
  claude.completeAction('a', '1\tone', { type: 'text', file: { numLines: 1 } })
  await expect(parts(page).last()).toHaveText('1 line')
  claude.completeText('Next')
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

test('shows what a command is for, and the command and its output when it opens', async ({ page, claude }) => {
  claude.startAction('a', 'Bash', { command: 'cat > /tmp/a.sh', description: 'Write the script' })
  await expect(parts(page)).toHaveText(['Bash', 'Write the script', 'running'])
  await line(page).click()
  await expect(box(page)).toHaveText('cat > /tmp/a.sh')
  claude.failAction('a', 'no space')
  await expect(box(page)).toHaveText(['cat > /tmp/a.sh', 'no space'])
  claude.startAction('b', 'Bash', { command: 'npm test', description: 'Run the tests' })
  await expect(group(page)).toHaveText('Ran 2 commandsRun the tests')
  claude.completeAction('b', 'passed')
  await line(page).click()
  await expect(box(page)).toHaveText(['npm test', 'passed'])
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

  claude.completeText('Next')
  claude.startAction('b', 'Edit', { file_path: '/a.ts' })
  claude.failAction('b', '<tool_use_error>File has not been read yet.</tool_use_error>')
  await expect(parts(page)).toHaveText(['Edit', '/a.ts', 'failed'])
  await expect(box(page)).toHaveText('File has not been read yet.')

  claude.completeText('Next')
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

  claude.completeText('Next')
  claude.startAction('b', 'Write', { file_path: '/b.ts' })
  claude.completeAction('b', 'Updated', { type: 'update', content: 'new', ...patch(['-old', '+new']) })
  await expect(changedLines(page)).toHaveText(['-old', '+new'])
})

test('shows the changed lines of a replaced and a deleted notebook cell', async ({ page, claude }) => {
  const results: [object, string[]][] = [
    [{ old_source: 'a = 1\nb = 1', new_source: 'a = 1\nb = 2', edit_mode: 'replace' }, ['-b = 1', '+b = 2']],
    [{ old_source: 'c = 1', new_source: 'ignored', edit_mode: 'delete' }, ['-c = 1']]
  ]
  for (const [index, [result, lines]] of results.entries()) {
    claude.startAction(String(index), 'NotebookEdit', { notebook_path: `/${index}.ipynb` })
    claude.completeAction(String(index), 'Updated', result)
    await expect(parts(page)).toHaveText(['NotebookEdit', `/${index}.ipynb`, 'done'])
    await expect(changedLines(page)).toHaveText(lines)
    claude.completeText('Next')
  }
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
    claude.completeText('Next')
  }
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
const command = (page: Page) => action(page).locator('.command')
const rows = (page: Page) => page.locator('.messages > :not(.prompt)')
const longCommand = `npm test -- ${'--project=desktop '.repeat(30)}&& echo end`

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

  test('name only the type that they contain', async ({ page, claude }) => {
    read(claude, 'a', '/a.ts')
    read(claude, 'b', '/a.ts')
    await expect(rows(page)).toHaveText(['Read 1 file'])
    claude.completeText('Next')
    search(claude, 'c')
    search(claude, 'd')
    search(claude, 'e')
    await expect(rows(page)).toHaveText(['Read 1 file', 'Next', 'Searched 3 times'])
  })

  test('end at text, a notice and a prompt', async ({ page, claude }) => {
    const pair = (id: string) => {
      search(claude, `${id}1`)
      search(claude, `${id}2`)
    }
    pair('a')
    claude.completeText('Text')
    pair('b')
    claude.startAction('command', 'Bash', { command: 'ls' })
    claude.completeAction('command', '')
    pair('c')
    claude.startAction('failed', 'Read', { file_path: '/no.ts' })
    claude.failAction('failed', 'No such file')
    pair('d')
    const messages = page.locator('.messages > *')
    const work = ['Searched 2 times', 'Text', 'Read 1 file, searched 6 times, ran 1 command1 failed']
    await expect(messages).toHaveText(['Hello', ...work])
    claude.fail('Notice')
    await sendPrompt(page, claude, 'Again')
    pair('e')
    await expect(messages).toHaveText(['Hello', /^Worked for/, 'Notice', 'Again', 'Searched 2 times'])
    await page.locator('.turn').click()
    await expect(messages).toHaveText(['Hello', /^Worked for/, ...work, 'Notice', 'Again', 'Searched 2 times'])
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

  test('take a running action, and stay open', async ({ page, claude }) => {
    search(claude, 'a')
    search(claude, 'b')
    await group(page).click()
    claude.startAction('c', 'Read', { file_path: '/c.ts' })
    await expect(rows(page)).toHaveText(['Read 1 file, searched 2 timesRead /c.ts', 'Grepadone', 'Grepbdone', 'Read/c.tsrunning'])
    claude.completeAction('c', '', { type: 'text', file: { numLines: 1 } })
    await expect(rows(page)).toHaveText(['Read 1 file, searched 2 times', 'Grepadone', 'Grepbdone', 'Read/c.ts1 line'])
  })

  test('keep an open output open, and close with it', async ({ page, claude }) => {
    claude.startAction('a', 'Grep', { pattern: 'a' })
    claude.completeAction('a', 'line\n'.repeat(100))
    await line(page).click()
    await box(page).evaluate((element) => element.scrollTo(0, 200))
    search(claude, 'b')
    await expect(group(page)).toHaveAttribute('aria-expanded', 'true')
    const first = page.locator('.action').first()
    await expect(first.locator('.action-box')).toBeVisible()
    expect(await first.locator('.action-box').evaluate((element) => element.scrollTop)).toBe(200)
    await first.locator('.action-line').click()
    await expect(first.locator('.action-box')).toBeHidden()
    await expect(rows(page)).toHaveCount(3)
    await first.locator('.action-line').click()
    await group(page).click()
    await expect(rows(page)).toHaveText(['Searched 2 times'])
    await group(page).click()
    await expect(rows(page)).toHaveCount(3)
    await expect(first.locator('.action-box')).toBeHidden()
  })

  test('are closed after a reload', async ({ page, claude }) => {
    search(claude, 'a')
    search(claude, 'b')
    await group(page).click()
    await expect(rows(page)).toHaveCount(3)
    await page.reload()
    await expect(rows(page)).toHaveText(['Searched 2 times'])
  })

  test('do not move the chat when they open at its end', async ({ page, claude }) => {
    claude.completeText('line\n\n'.repeat(60))
    for (let index = 0; index < 20; index++) search(claude, String(index))
    await expect(group(page)).toHaveText('Searched 20 times')
    const position = await group(page).boundingBox()
    await group(page).click()
    await expect(rows(page)).toHaveCount(22)
    claude.completeText('Next')
    await expect(page.locator('.answer').last()).toHaveText('Next')
    expect(await group(page).boundingBox()).toEqual(position)
  })
})

test('names the provider of tools, and keeps changes and failures in a group closed', async ({ page, claude }) => {
  for (const id of ['a', 'b']) {
    claude.startAction(id, 'mcp__claude_ai_Slack__slack_read_thread', {})
    claude.completeAction(id, 'text')
  }
  claude.startAction('c', 'Edit', { file_path: '/a.ts' })
  claude.completeAction('c', '', patch(['+new']))
  claude.startAction('d', 'Bash', { command: 'false' })
  claude.failAction('d', 'Exit code 1')
  await expect(rows(page)).toHaveText(['Edited 1 file, ran 1 command, used Slack 2 times1 failed'])
  await group(page).click()
  const boxes = page.locator('.action-box').filter({ visible: true })
  await expect(rows(page)).toHaveCount(5)
  await expect(boxes).toHaveCount(0)
  await line(page).click()
  await expect(boxes).toHaveText('Exit code 1')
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

  test('has no line when it used no tools', async ({ page, claude }) => {
    claude.answer('Answer')
    await expect(page.locator('.work-status')).toHaveCount(0)
    await expect(rows(page)).toHaveText(['Answer'])
  })
})

test.describe('long command', () => {
  const height = (page: Page) => command(page).evaluate((element) => element.clientHeight)

  test('shows one row, and all of it with its output after a click', async ({ page, claude }) => {
    claude.startAction('a', 'Bash', { command: longCommand })
    claude.completeAction('a', 'passed')
    await expect(parts(page).last()).toHaveText('done')
    const row = await height(page)
    expect(row).toBeLessThan(25)
    await expect(command(page)).toHaveCSS('-webkit-line-clamp', '1')
    const [name, text, result] = await Promise.all([0, 1, 2].map((index) => parts(page).nth(index).boundingBox()))
    expect([text!.y, result!.y]).toEqual([name!.y, name!.y])
    await line(page).click()
    expect(await height(page)).toBeGreaterThan(row * 2)
    await expect(box(page)).toHaveText('passed')
    await line(page).click()
    expect(await height(page)).toBe(row)
    await expect(box(page)).toBeHidden()
  })

  test('opens while it runs, and stays open when it completes', async ({ page, claude }) => {
    claude.startAction('a', 'Bash', { command: 'echo one\necho two' })
    await expect(action(page).locator('summary')).toBeVisible()
    const row = await height(page)
    await line(page).click()
    expect(await height(page)).toBe(row * 2)
    claude.completeAction('a', 'one\ntwo')
    await expect(parts(page).last()).toHaveText('done')
    expect(await height(page)).toBe(row * 2)
    await expect(box(page)).toBeVisible()
  })

  test('opens when it has no output', async ({ page, claude }) => {
    claude.startAction('a', 'Bash', { command: longCommand })
    claude.completeAction('a', '')
    await expect(parts(page).last()).toHaveText('done')
    await expect(action(page).locator('summary')).toBeVisible()
    const row = await height(page)
    await action(page).locator('summary').click()
    expect(await height(page)).toBeGreaterThan(row)
    await expect(box(page)).toHaveCount(0)
  })

  test('keeps the reason of a failure visible', async ({ page, claude }) => {
    claude.startAction('a', 'Bash', { command: longCommand })
    claude.failAction('a', 'Exit code 1')
    await expect(box(page)).toHaveText('Exit code 1')
    await expect(action(page).locator('summary')).toBeVisible()
    const row = await height(page)
    await action(page).locator('summary').click()
    expect(await height(page)).toBeGreaterThan(row)
    await expect(box(page)).toBeVisible()
    await line(page).click()
    expect(await height(page)).toBe(row)
    await expect(box(page)).toBeVisible()
  })

  test('is only a command that does not fit in the window', async ({ anvil, page, claude }) => {
    claude.startAction('a', 'Bash', { command: 'npm test -- --project=desktop --grep refresh' })
    await expect(parts(page).last()).toHaveText('running')
    await expect(action(page).locator('summary')).toHaveCount(0)
    const resize = (width: number) =>
      anvil.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 900), width)
    await resize(400)
    await expect(action(page).locator('summary')).toHaveCount(1)
    await resize(1200)
    await expect(action(page).locator('summary')).toHaveCount(0)
  })
})
