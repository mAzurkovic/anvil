import type { Page } from '@playwright/test'
import { mkdir, rm, truncate, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, startConversation, test, type FakeClaude } from './anvil'

const panel = (page: Page) => page.getByRole('region', { name: 'File panel' })
const view = (page: Page) => panel(page).locator('.file-view')
const code = (page: Page) => panel(page).locator('.file-code pre').last()
const show = (page: Page, name: 'File' | 'Changes') =>
  panel(page).getByRole('button', { name, exact: true })
const close = (page: Page) => page.getByRole('button', { name: 'Close file panel' })
const fileName = (page: Page, name: string) =>
  page.locator('.chat').getByRole('button', { name, exact: true }).filter({ visible: true }).last()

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
