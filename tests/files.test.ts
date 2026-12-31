import type { ElectronApplication, Page } from '@playwright/test'
import { mkdir, rm, truncate, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, sendPrompt, startConversation, startNext, test, type FakeClaude } from './anvil'

const panel = (page: Page) => page.getByRole('region', { name: 'File panel' })
const view = (page: Page) => panel(page).locator('.file-view')
const numbers = (page: Page) => panel(page).locator('.line-numbers')
const code = (page: Page) => panel(page).locator('.file-code pre').last()
const show = (page: Page, name: 'File' | 'Changes') =>
  panel(page).getByRole('button', { name, exact: true })
const close = (page: Page) => page.getByRole('button', { name: 'Close file panel' })
const fileName = (page: Page, name: string) =>
  page.locator('.chat').getByRole('button', { name, exact: true }).filter({ visible: true }).last()
const resize = (anvil: ElectronApplication, width: number) =>
  anvil.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 900), width)

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)

let actions = 0

function act(claude: FakeClaude, name: string, file_path: string, result: object = {}) {
  const id = `action-${actions++}`
  claude.startAction(id, name, { file_path, notebook_path: file_path })
  claude.completeAction(id, 'output', result)
}

const edited = (...lines: string[]) => ({ structuredPatch: [{ lines }] })

test.beforeEach(({ anvil, page, claude, folder }) => startConversation(anvil, page, claude, folder))

test('opens a file from its name on each line that names a file', async ({ page, claude, folder }) => {
  for (const name of ['Read', 'Edit', 'Write', 'NotebookEdit']) {
    await writeFile(join(folder, `${name}.txt`), `text of ${name}`)
    act(claude, name, join(folder, `${name}.txt`))
    claude.completeText('Next')
    await fileName(page, `${name}.txt`).click()
    await expect(panel(page).locator('.path')).toHaveText(`${name}.txt`)
    await expect(code(page)).toHaveText(`text of ${name}`)
  }
  await expect(page.locator('.action-box').filter({ visible: true })).toHaveCount(0)
  await page.locator('.action-line', { hasText: 'Read.txt' }).locator('.action-name').click()
  await expect(page.locator('.action-box').filter({ visible: true })).toHaveText('output')
  act(claude, 'Bash', 'x')
  claude.startAction('grep', 'Grep', { pattern: 'Read.txt' })
  await expect(page.locator('.action-line', { hasText: 'Grep' }).getByRole('button')).toHaveCount(0)
  await close(page).click()
  await expect(panel(page)).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeFocused()
})

test('opens a file outside the folder, and one that a failed or a denied action names', async ({ page, claude, dataFolder }) => {
  const outside = join(dataFolder, 'settings.txt')
  await writeFile(outside, 'outside')
  claude.startAction('failed', 'Read', { file_path: outside })
  claude.failAction('failed', 'No')
  await fileName(page, outside).click()
  await expect(code(page)).toHaveText('outside')
  await close(page).click()
  claude.completeText('Next')
  claude.askToRun('denied', 'Write', { file_path: outside, content: 'new' })
  await page.getByRole('button', { name: 'Deny' }).click()
  await expect(page.locator('.action')).toHaveCount(2)
  await fileName(page, outside).click()
  await expect(code(page)).toHaveText('outside')
  await show(page, 'Changes').click()
  await expect(view(page)).toHaveText('No changes in this session.')
})

test('opens a file that an answer names', async ({ page, claude, folder }) => {
  await mkdir(join(folder, 'src'))
  await writeFile(join(folder, 'src/a.ts'), 'code')
  await writeFile(join(folder, 'my notes é.md'), '# Notes `src/a.ts`')
  const full = join(folder, 'src/a.ts')
  const names = ['src/a.ts', 'src/a.ts:12', 'src/a.ts:12:5', 'src/a.ts:3-9', 'src/a.ts#L3-L9', full]
  claude.completeText(names.map((name) => `- \`${name}\``).join('\n'))
  for (const name of names) {
    await fileName(page, name).click()
    await expect(panel(page).locator('.path')).toHaveText('src/a.ts')
    await expect(code(page)).toHaveText('code')
    await close(page).click()
  }
  claude.completeText('[code](src/a.ts:1), [`both`](src/a.ts), [one](my%20notes%20é.md), [two](<my notes é.md>)')
  for (const name of ['code', 'both']) {
    await fileName(page, name).click()
    await expect(code(page)).toHaveText('code')
    await close(page).click()
  }
  for (const name of ['one', 'two']) {
    await fileName(page, name).click()
    await expect(view(page).getByRole('heading', { name: 'Notes' })).toBeVisible()
    await expect(view(page).getByRole('button')).toHaveCount(0)
    await close(page).click()
  }
})

test('shows the changes of a file that an answer names', async ({ page, claude, folder }) => {
  await writeFile(join(folder, 'a.txt'), 'two')
  act(claude, 'Edit', 'a.txt', edited('-one', '+two'))
  claude.completeText('I changed `a.txt:1`.')
  await fileName(page, 'a.txt:1').click()
  await show(page, 'Changes').click()
  await expect(view(page).locator('pre div')).toHaveText(['-one', '+two'])
  await show(page, 'File').click()
  await expect(code(page)).toHaveText('two')
})

test('makes no link in an answer from text that is not a file', async ({ page, claude, folder }) => {
  await mkdir(join(folder, 'src'))
  await writeFile(join(folder, 'a.txt'), 'text')
  claude.completeText(
    '`none.txt` `src` `npm test` [gone](none.txt) [bad](%E0%A4%A) [`a.txt`](https://example.com)\n\n```\na.txt\n```\n\n`a.txt`'
  )
  await expect(fileName(page, 'a.txt')).toBeVisible()
  await expect(page.locator('.answer .file-name')).toHaveCount(1)
})

test('gives the UI only files that an answer names', async ({ page, claude, folder }) => {
  await writeFile(join(folder, 'a.txt'), 'text')
  await writeFile(join(folder, 'secret.txt'), 'secret')
  claude.completeText('See `a.txt`')
  await expect(fileName(page, 'a.txt')).toBeVisible()
  const replies = await page.evaluate(async () => {
    const { front } = await window.anvil.getState()
    const { id } = (await window.anvil.loadItems(front)).find(({ kind }) => kind === 'text')!
    return Promise.all([
      window.anvil.findFile(front, id, 'secret.txt'),
      window.anvil.readFile(front, id, 'secret.txt'),
      window.anvil.readFile(front, id),
      window.anvil.readFile(front, id, 'a.txt')
    ])
  })
  expect(replies).toEqual([undefined, undefined, undefined, { text: 'text' }])
})

test('gives the UI only files that a line names', async ({ page, claude }) => {
  claude.startAction('command', 'Bash', { command: '/etc/hosts' })
  claude.startAction('search', 'Grep', { pattern: '/etc/hosts' })
  claude.startAction('empty', 'Read', {})
  await page.locator('.group').click()
  await expect(page.locator('.action')).toHaveCount(3)
  const replies = await page.evaluate(async () => {
    const { front } = await window.anvil.getState()
    const ids = ['command', 'search', 'empty', '/etc/hosts']
    return Promise.all(ids.map((id) => window.anvil.readFile(front, id)))
  })
  expect(replies).toEqual([undefined, undefined, undefined, undefined])
})

test('shows code with colors and line numbers', async ({ page, claude, folder }) => {
  await writeFile(join(folder, 'a.ts'), 'const a = 1\r\n\r\nexport { a }\r\n')
  act(claude, 'Read', 'a.ts')
  await fileName(page, 'a.ts').click()
  expect(await numbers(page).textContent()).toBe('1\n2\n3')
  expect(await code(page).textContent()).toBe('const a = 1\n\nexport { a }\n')
  await expect(code(page).locator('.hljs-keyword').first()).toHaveCSS('color', 'rgb(124, 58, 237)')
  const heights = await panel(page).locator('.file-code pre').evaluateAll((parts) =>
    parts.map((part) => part.clientHeight)
  )
  expect(heights[0]).toBe(heights[1])
})

test('shows Markdown as formatted text with no scripts or web images', async ({ page, claude, folder }) => {
  await writeFile(
    join(folder, 'README.md'),
    '# Title\n\n**bold** ![web](https://example.com/a.png)\n\n<script>window.bad = 1</script>'
  )
  act(claude, 'Read', 'README.md')
  await fileName(page, 'README.md').click()
  await expect(view(page).getByRole('heading', { name: 'Title' })).toBeVisible()
  await expect(view(page).locator('strong')).toHaveText('bold')
  await expect(view(page).locator('img, script')).toHaveCount(0)
})

test('shows a picture by its content', async ({ page, claude, folder }) => {
  await writeFile(join(folder, 'wrong-name.jpg'), png)
  act(claude, 'Read', 'wrong-name.jpg')
  await fileName(page, 'wrong-name.jpg').click()
  const picture = view(page).getByRole('img', { name: 'wrong-name.jpg' })
  await expect(picture).toHaveAttribute('src', /^data:image\/png/)
  await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1)
})

test('says why it cannot show a file, and still shows the changes', async ({ page, claude, folder }) => {
  const tooLarge = 'This file is too large to show.'
  const cannotShow = 'Anvil cannot show this file.'
  await writeFile(join(folder, 'large.txt'), 'a'.repeat(1_000_001))
  await writeFile(join(folder, 'large.png'), png)
  await truncate(join(folder, 'large.png'), 20_000_001)
  await writeFile(join(folder, 'binary.bin'), Buffer.from([1, 0, 2]))
  await writeFile(join(folder, 'other.pdf'), Buffer.from([0x25, 0x50, 0x44, 0x46, 0xe2, 0xe3]))
  await mkdir(join(folder, 'directory'))
  const cases = {
    'none.txt': 'This file does not exist.',
    'large.txt': tooLarge,
    'large.png': tooLarge,
    'binary.bin': cannotShow,
    'other.pdf': cannotShow,
    directory: cannotShow
  }
  for (const [name, problem] of Object.entries(cases)) {
    act(claude, 'Edit', name, edited(`+${name}`))
    claude.completeText('Next')
    await fileName(page, name).click()
    await expect(view(page)).toHaveText(problem)
    await show(page, 'Changes').click()
    await expect(view(page)).toHaveText(`+${name}`)
  }
})

test('shows files at the exact limits, and an empty file', async ({ page, claude, folder }) => {
  await writeFile(join(folder, 'text.txt'), `${'é'.repeat(499_999)}\n\n`)
  await writeFile(join(folder, 'picture.png'), png)
  await truncate(join(folder, 'picture.png'), 20_000_000)
  await writeFile(join(folder, 'empty.txt'), '')
  for (const name of ['text.txt', 'picture.png', 'empty.txt']) act(claude, 'Edit', name)
  await page.locator('.group').click()
  await fileName(page, 'text.txt').click()
  await expect(numbers(page)).toHaveText(/^1\s2$/)
  await fileName(page, 'picture.png').click()
  await expect(view(page).getByRole('img')).toBeVisible()
  await fileName(page, 'empty.txt').click()
  await expect(numbers(page)).toHaveText('1')
})

test('shows new content after each action, also a command, and when the user opens the file again', async ({ page, claude, folder }) => {
  const file = join(folder, 'a.txt')
  await writeFile(file, 'one')
  act(claude, 'Read', 'a.txt')
  await fileName(page, 'a.txt').click()
  await expect(code(page)).toHaveText('one')
  claude.startAction('command', 'Bash', { command: 'echo two > a.txt' })
  await writeFile(file, 'two')
  claude.completeAction('command', '')
  await expect(code(page)).toHaveText('two')
  await writeFile(file, 'three')
  await page.locator('.group').click()
  await fileName(page, 'a.txt').click()
  await expect(code(page)).toHaveText('three')
  claude.startAction('remove', 'Bash', { command: 'rm a.txt' })
  await rm(file)
  claude.completeAction('remove', '')
  await expect(view(page)).toHaveText('This file does not exist.')
})

test('shows all changes of the file in their order, and adds new ones', async ({ page, claude, folder }) => {
  act(claude, 'Write', join(folder, 'a.ipynb'), { type: 'create', content: 'one\n', structuredPatch: [] })
  act(claude, 'Edit', join(folder, 'b.txt'), edited('+other file'))
  act(claude, 'Edit', 'a.ipynb', edited('-one', '+two'))
  await page.locator('.group').click()
  await fileName(page, 'a.ipynb').click()
  await show(page, 'Changes').click()
  await expect(show(page, 'Changes')).toHaveAttribute('aria-pressed', 'true')
  await expect(view(page).locator('pre div')).toHaveText(['+one', '-one', '+two'])
  await expect(view(page).locator('.removed')).toHaveCSS('color', 'rgb(180, 35, 24)')
  act(claude, 'NotebookEdit', 'a.ipynb', { old_source: '', new_source: 'cell', edit_mode: 'insert' })
  await expect(view(page).locator('pre div')).toHaveText(['+one', '-one', '+two', '+cell'])
  await fileName(page, 'b.txt').click()
  await expect(show(page, 'File')).toHaveAttribute('aria-pressed', 'true')
})

test('keeps one panel for each session', async ({ page, claude, claudes, folder }) => {
  await writeFile(join(folder, 'a.txt'), 'first')
  await writeFile(join(folder, 'b.txt'), 'second')
  act(claude, 'Edit', 'a.txt', edited('+first'))
  await fileName(page, 'a.txt').click()
  await show(page, 'Changes').click()
  const second = await startNext(page, claudes, 'Second')
  await expect(panel(page)).toHaveCount(0)
  act(second, 'Read', 'b.txt')
  await fileName(page, 'b.txt').click()
  await expect(code(page).filter({ visible: true })).toHaveText('second')
  await page.locator('.tab-title', { hasText: 'Hello' }).click()
  await expect(panel(page).locator('.path')).toHaveText('a.txt')
  await expect(view(page)).toHaveText('+first')
})

test('closes the panel at a restart, and opens files and changes from before', async ({ anvil, page, claude, folder, launch }) => {
  await writeFile(join(folder, 'a.txt'), 'now')
  act(claude, 'Edit', join(folder, 'a.txt'), edited('+before'))
  claude.end()
  await page.locator('.turn').click()
  await fileName(page, 'a.txt').click()
  await expect(code(page)).toHaveText('now')
  await panel(page).getByRole('separator').press('ArrowLeft')
  const width = (await panel(page).boundingBox())!.width
  await anvil.close()
  const after = await (await launch()).firstWindow()
  await after.locator('.turn').click()
  await expect(panel(after)).toHaveCount(0)
  await fileName(after, 'a.txt').click()
  await expect(code(after)).toHaveText('now')
  expect((await panel(after).boundingBox())!.width).toBe(width)
  await show(after, 'Changes').click()
  await expect(view(after)).toHaveText('+before')
  await sendPrompt(after, claude, 'Next')
})

test('starts at half of the space, and keeps the chat and the panel in view', async ({ anvil, page, claude }) => {
  act(claude, 'Read', 'a.txt')
  await fileName(page, 'a.txt').click()
  const widthOf = async (selector: string) => (await page.locator(selector).boundingBox())!.width
  const space = () => widthOf('.sessions')
  expect(await widthOf('.file-panel')).toBe(Math.round((await space()) / 2))
  const drag = async (x: number) => {
    const edge = (await panel(page).getByRole('separator').boundingBox())!
    await page.mouse.move(edge.x + edge.width / 2, 300)
    await page.mouse.down()
    await page.mouse.move(x, 300, { steps: 5 })
    await page.mouse.up()
  }
  const right = await page.evaluate(() => window.innerWidth)
  await drag(right - 380)
  await expect.poll(() => widthOf('.file-panel')).toBe(380)
  await drag(right - 1)
  await expect.poll(() => widthOf('.file-panel')).toBe(320)
  await drag(0)
  await expect.poll(() => widthOf('.chat')).toBe(320)
  await resize(anvil, 700)
  await expect.poll(space).toBeLessThan(450)
  await expect.poll(async () => (await widthOf('.chat')) / (await space())).toBeCloseTo(0.5, 1)
  await expect(panel(page)).toBeInViewport({ ratio: 1 })
  const heightOf = async (selector: string) => (await page.locator(selector).boundingBox())!.height
  // The prompt box and its options take the rest. This works for each height of the window.
  expect((await heightOf('.sessions')) - (await heightOf('.chat'))).toBeLessThan(400)
  const options = (await page.locator('.session-options').boundingBox())!
  expect(options.x + options.width).toBeLessThanOrEqual((await panel(page).boundingBox())!.x)
})
