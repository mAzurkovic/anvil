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
const CLOSED = 'The request closed before the user answered.'

test.beforeEach(({ anvil, page, claude, folder }) => startConversation(anvil, page, claude, folder))

test.describe('request', () => {
  test('to run a command shows the full command', async ({ page, claude }) => {
    const command = `npm test -- ${'long '.repeat(100)}&&\n  npm run lint`
    claude.askToRun('a', 'Bash', { command, description: 'Tests' })
    await expect(title(page)).toHaveText('Run this command?')
    expect(await box(page).textContent()).toBe(command)
  })

  test('to start a plan shows the full plan', async ({ page, claude }) => {
    claude.askToRun('a', 'ExitPlanMode', { plan: '# Plan\n\n1. **Do** it' })
    await expect(title(page)).toHaveText('Start this plan?')
    expect(await box(page).textContent()).toBe('# Plan\n\n1. **Do** it')
  })

  test('for another action shows all its input', async ({ page, claude }) => {
    const input = { url: 'https://example.com/a', prompt: 'Sum up' }
    claude.askToRun('a', 'WebFetch', input)
    await expect(title(page)).toHaveText('Allow WebFetch?')
    expect(JSON.parse((await box(page).textContent())!)).toEqual(input)
  })

  test('shows for an action that is not in the chat', async ({ page, claude }) => {
    claude.requestApproval('a', 'SandboxNetworkAccess', { host: 'example.com' })
    await expect(title(page)).toHaveText('Allow SandboxNetworkAccess?')
    await deny(page).click()
    await expect.poll(() => claude.answers).toEqual([{ id: 'a', behavior: 'deny', message: DENIED }])
    await expect(request(page)).toHaveCount(0)
  })

  test('shows the reason as one line of plain text, and no line without a reason', async ({ page, claude }) => {
    claude.askToRun('a', 'Bash', { command: 'ls' }, '\u001b[1mls\u001b[22m needs\n<b>approval</b>')
    const reason = request(page).locator('.approval-reason')
    expect(await reason.textContent()).toBe('ls needs <b>approval</b>')
    const positions = await Promise.all([box(page), reason, allow(page)].map((part) => part.boundingBox()))
    expect(positions.map((position) => position!.y)).toEqual(positions.map((position) => position!.y).sort((a, b) => a - b))
    await allow(page).click()
    claude.askToRun('b', 'Bash', { command: 'pwd' })
    await expect(box(page)).toHaveText('pwd')
    await expect(reason).toHaveCount(0)
  })

  test('shows plain text in a box that scrolls, with the buttons below it', async ({ page, claude }) => {
    const command = `<b>x</b> [a](https://example.com) ![x](https://example.com/x.png)${' long'.repeat(200)}\n${'line\n'.repeat(100)}end`
    claude.askToRun('a', 'Bash', { command })
    expect(await box(page).textContent()).toBe(command)
    await expect(box(page).locator('b, a, img')).toHaveCount(0)
    const position = (await box(page).boundingBox())!
    expect(position.height).toBe(320)
    expect((await allow(page).boundingBox())!.y - position.y - position.height).toBeLessThan(20)
    await box(page).evaluate((element) => element.scrollTo(200, 200))
    expect(await box(page).evaluate((element) => [element.scrollLeft, element.scrollTop])).toEqual([200, 200])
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

  test('shows all the input when no line changes', async ({ page, claude, folder }) => {
    const notebook_path = join(folder, 'a.ipynb')
    const cells = [{ id: 'one', cell_type: 'code', source: 'a = 1' }]
    await writeFile(notebook_path, JSON.stringify({ cells }))
    const input = { notebook_path, cell_id: 'one', new_source: 'a = 1', cell_type: 'markdown' }
    claude.askToRun('a', 'NotebookEdit', input)
    await expect(title(page)).toHaveText('Edit a.ipynb?')
    expect(JSON.parse((await box(page).textContent())!)).toEqual(input)
  })

  test('shows all old and new lines when the comparison takes too long', async ({ page, claude, folder }) => {
    const file_path = join(folder, 'a.txt')
    const text = (divisor: number) =>
      Array.from({ length: 40_000 }, (_, index) => `${(index * index) % divisor}\n`).join('')
    await writeFile(file_path, text(97))
    claude.askToRun('a', 'Write', { file_path, content: text(89) })
    await expect(changedLines(page)).toHaveCount(80_000, { timeout: 20_000 })
    await expect(changedLines(page).nth(39_999)).toHaveClass('removed')
    await expect(changedLines(page).nth(40_000)).toHaveClass('added')
  })

  test('shows the full path of a file outside the folder', async ({ page, claude, folder }) => {
    claude.askToRun('a', 'Write', { file_path: `${folder}-other/a.ts`, content: 'a' })
    await expect(title(page)).toHaveText(`Edit ${folder}-other/a.ts?`)
  })

  test('shows the source of a notebook cell', async ({ page, claude, folder }) => {
    const notebook_path = join(folder, 'a.ipynb')
    const cells = [
      { id: 'one', source: ['a = 1\n', 'b = 1'] },
      { source: 'c = 1' }
    ]
    await writeFile(notebook_path, JSON.stringify({ cells }))
    const edits: [object, string[]][] = [
      [{ cell_id: 'one', new_source: 'a = 1\nb = 2' }, ['-b = 1', '+b = 2']],
      [{ cell_id: 'cell-1', new_source: 'c = 2' }, ['-c = 1', '+c = 2']],
      [{ cell_id: 'one', new_source: 'd = 1', edit_mode: 'insert' }, ['+d = 1']],
      [{ cell_id: 'one', new_source: '', edit_mode: 'delete' }, ['-a = 1', '-b = 1']]
    ]
    for (const [index, [edit, lines]] of edits.entries()) {
      claude.askToRun(String(index), 'NotebookEdit', { notebook_path, ...edit })
      await expect(title(page)).toHaveText('Edit a.ipynb?')
      expect(await changedLines(page).allTextContents()).toEqual(lines)
      await deny(page).click()
      await expect(request(page)).toHaveCount(0)
    }
  })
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
    await expect(working(page)).toHaveText('Working')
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
    await expect(working(page)).toHaveText('Working')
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
    await expect(working(page)).toHaveText('Working')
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
    await expect(working(page)).toHaveText('Working')
  })

  test('goes away when the turn ends', async ({ page, claude }) => {
    claude.askToRun('a', 'Bash', { command: 'ls' })
    await expect(request(page)).toBeVisible()
    claude.end()
    await expect(request(page)).toHaveCount(0)
    await page.locator('.turn').click()
    await expect(actionLine(page)).toHaveText('Bashlsfailed')
    await expect.poll(() => claude.answers).toEqual([{ id: 'a', behavior: 'deny', message: CLOSED }])
  })

  test('goes away when Claude Code stops, and the conversation continues', async ({ page, claude }) => {
    claude.askToRun('a', 'Bash', { command: 'ls' })
    await expect(request(page)).toBeVisible()
    claude.exit(1)
    await expect(request(page)).toHaveCount(0)
    await expect(page.getByRole('alert')).toBeVisible()
    expect(claude.answers).toEqual([])
    await sendPrompt(page, claude, 'Again')
    await expect(working(page)).toHaveText('Working')
  })

  test('goes away when Claude Code withdraws it', async ({ page, claude }) => {
    claude.askToRun('a', 'Bash', { command: 'ls' })
    await expect(request(page)).toBeVisible()
    claude.withdrawApproval('a')
    await expect(request(page)).toHaveCount(0)
    await expect(working(page)).toHaveText('Working')
    expect(claude.answers.filter(({ behavior }) => behavior === 'allow')).toEqual([])
  })

  test('does not keep the window open', async ({ anvil, page, claude }) => {
    claude.askToRun('a', 'Bash', { command: 'ls' })
    await expect(request(page)).toBeVisible()
    const exited = new Promise((resolve) => anvil.process().once('exit', resolve))
    await page.close()
    expect(await exited).toBe(0)
    expect(claude.answers.filter(({ behavior }) => behavior === 'allow')).toEqual([])
  })
})

test('a message goes to Claude while a request is open and does not answer it', async ({ page, claude }) => {
  claude.askToRun('a', 'Bash', { command: 'ls' })
  await expect(request(page)).toBeVisible()
  await sendPrompt(page, claude, 'Use the other folder')
  await expect(page.locator('.prompt')).toHaveText(['Hello', 'Use the other folder'])
  await expect(request(page)).toBeVisible()
  await expect(working(page)).toHaveCount(0)
  expect(claude.answers).toEqual([])
  await allow(page).click()
  await expect.poll(() => claude.answers.map(({ behavior }) => behavior)).toEqual(['allow'])
  await expect(working(page)).toHaveText('Working')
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

test('a request is at the end of the chat and leaves the focus in the prompt box', async ({ page, claude }) => {
  await page.getByLabel('Message').fill('Next')
  claude.completeText('line\n\n'.repeat(60))
  claude.askToRun('a', 'Bash', { command: 'ls' })
  claude.completeText('More')
  await expect(page.locator('.messages > *').last()).toHaveClass('approval')
  await expect(page.locator('.answer').last()).toHaveText('More')
  await expect(allow(page)).toBeInViewport()
  await expect(page.getByLabel('Message')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(request(page)).toBeVisible()
  expect(claude.answers).toEqual([])
})

test('a request does not move the chat after the user scrolls up', async ({ page, claude }) => {
  claude.completeText('line\n\n'.repeat(60))
  await expect(page.locator('.answer p')).toHaveCount(60)
  const chat = page.locator('.chat')
  const scrollTop = () => chat.evaluate((element) => element.scrollTop)
  const end = await scrollTop()
  await chat.hover()
  await page.mouse.wheel(0, -300)
  await expect.poll(scrollTop).toBe(end - 300)
  claude.askToRun('a', 'Bash', { command: 'ls' })
  await expect(request(page)).toHaveCount(1)
  expect(await scrollTop()).toBe(end - 300)
})
