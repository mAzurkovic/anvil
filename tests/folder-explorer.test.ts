import type { ElectronApplication, Page } from '@playwright/test'
import { chmod, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  closeQuestion,
  expect,
  FakeClaude,
  sendPrompt,
  startConversation,
  test
} from './anvil'

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Select a folder' })
const filterBox = (page: Page) => dialog(page).getByRole('textbox', { name: 'Filter this folder' })
const pathInput = (page: Page) => dialog(page).getByRole('textbox', { name: 'Folder path' })
const upButton = (page: Page) => dialog(page).getByRole('button', { name: 'Up', exact: true })
const selectButton = (page: Page) => dialog(page).getByRole('button', { name: 'Select', exact: true })
const cancelButton = (page: Page) => dialog(page).getByRole('button', { name: 'Cancel', exact: true })
const editPathButton = (page: Page) => dialog(page).getByRole('button', { name: 'Edit path', exact: true })
const breadcrumbs = (page: Page) => dialog(page).getByRole('navigation', { name: 'Current folder' })
const rows = (page: Page) => dialog(page).getByRole('option')
const row = (page: Page, name: string) => rows(page).filter({ hasText: name })
const showHiddenBox = (page: Page) => dialog(page).getByRole('checkbox', { name: 'Show hidden' })
const folderButton = (page: Page) => page.locator('button.folder').filter({ visible: true })
const message = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const settings = (page: Page) => page.getByRole('dialog', { name: 'Settings' })

async function setHome(anvil: ElectronApplication, home: string) {
  await anvil.evaluate((_, dir) => {
    process.env.HOME = dir
  }, home)
}

async function openExplorer(page: Page) {
  await folderButton(page).click()
  await expect(dialog(page)).toBeVisible()
  await expect(editPathButton(page)).toBeEnabled()
}

async function enterPath(page: Page, path: string) {
  await editPathButton(page).click()
  await pathInput(page).fill(path)
  await pathInput(page).press('Enter')
}

async function openFolderInExplorer(page: Page, path: string) {
  await enterPath(page, path)
  await expect(pathInput(page)).toHaveCount(0)
}

test('opens the in-app explorer at home or session folder, and never uses the macOS dialog', async ({
  anvil,
  page,
  claude,
  folder
}) => {
  const home = join(folder, 'home')
  const project = join(home, 'projects/demo')
  await mkdir(project, { recursive: true })
  await setHome(anvil, home)

  await anvil.evaluate(({ dialog }) => {
    Object.assign(globalThis, { systemDialogOpened: false })
    dialog.showOpenDialog = async () => {
      Object.assign(globalThis, { systemDialogOpened: true })
      return { canceled: true, filePaths: [] }
    }
  })

  await openExplorer(page)
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~'])
  expect(
    await anvil.evaluate(() => (globalThis as unknown as { systemDialogOpened: boolean }).systemDialogOpened)
  ).toBe(false)

  await openFolderInExplorer(page, '~/projects/demo')
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~', 'projects', 'demo'])
  await selectButton(page).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(folderButton(page)).toHaveText('~/projects/demo')
  await expect(message(page)).toBeFocused()

  await openExplorer(page)
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~', 'projects', 'demo'])
  await cancelButton(page).click()
  await expect(dialog(page)).toHaveCount(0)

  await rm(project, { recursive: true })
  await openExplorer(page)
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~'])
  await selectButton(page).click()
  await expect(folderButton(page)).toHaveText('~')

  await sendPrompt(page, claude, 'Hello')
  await expect(folderButton(page)).toHaveCount(0)
  await page.locator('div.folder').filter({ visible: true }).click()
  await expect(dialog(page)).toHaveCount(0)
})

test('sorts folders before files ignoring case, handles symlinks, and dims files', async ({
  anvil,
  page,
  folder
}) => {
  const root = join(folder, 'workspace')
  const targetDir = join(folder, 'linked-target')
  const targetFile = join(folder, 'target.txt')
  await mkdir(join(root, 'docs'), { recursive: true })
  await mkdir(join(root, 'Beta'), { recursive: true })
  await mkdir(join(root, 'alpha'), { recursive: true })
  await mkdir(targetDir, { recursive: true })
  await mkdir(join(targetDir, 'inside'), { recursive: true })
  await writeFile(targetFile, 'hello')
  await writeFile(join(root, 'README.md'), 'readme')
  await writeFile(join(root, 'package.json'), '{}')
  await symlink(targetDir, join(root, 'dir-link'))
  await symlink(targetFile, join(root, 'file-link'))
  await symlink(join(folder, 'missing-target'), join(root, 'broken-link'))

  await setHome(anvil, root)
  await openExplorer(page)

  await expect(rows(page)).toHaveText([
    'alpha',
    'Beta',
    'dir-link',
    'docs',
    'broken-link',
    'file-link',
    'package.json',
    'README.md'
  ])

  for (const name of ['alpha', 'Beta', 'dir-link', 'docs']) {
    await expect(row(page, name)).not.toHaveAttribute('aria-disabled', 'true')
  }
  for (const name of ['broken-link', 'file-link', 'package.json', 'README.md']) {
    await expect(row(page, name)).toHaveAttribute('aria-disabled', 'true')
  }

  const folderColor = await row(page, 'docs').evaluate((el) => getComputedStyle(el).color)
  const fileColor = await row(page, 'package.json').evaluate((el) => getComputedStyle(el).color)
  expect(fileColor).not.toBe(folderColor)

  await row(page, 'docs').click()
  await expect(row(page, 'docs')).toHaveAttribute('aria-selected', 'true')
  await row(page, 'package.json').click({ force: true })
  await row(page, 'package.json').dblclick({ force: true })
  await row(page, 'file-link').dblclick({ force: true })
  await row(page, 'broken-link').dblclick({ force: true })
  await expect(row(page, 'docs')).toHaveAttribute('aria-selected', 'true')
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~'])

  await row(page, 'dir-link').dblclick()
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~', 'dir-link'])
  await expect(rows(page)).toHaveText(['inside'])
})

test('navigates with breadcrumbs, Up button, and path input including errors', async ({
  anvil,
  page,
  folder
}) => {
  const home = join(folder, 'home')
  const nested = join(home, 'projects/demo/sub')
  const file = join(home, 'note.txt')
  await mkdir(nested, { recursive: true })
  await writeFile(file, 'text')
  await setHome(anvil, home)

  await openExplorer(page)
  await openFolderInExplorer(page, '~/projects/demo/sub')
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~', 'projects', 'demo', 'sub'])

  await upButton(page).click()
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~', 'projects', 'demo'])

  await breadcrumbs(page).getByRole('button', { name: '~', exact: true }).click()
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~'])

  await enterPath(page, '~/does-not-exist')
  await expect(dialog(page).getByRole('alert')).toHaveText('This folder does not exist.')
  await expect(pathInput(page)).toBeVisible()

  await pathInput(page).fill('   ')
  await pathInput(page).press('Enter')
  await expect(dialog(page).getByRole('alert')).toHaveText('Enter a folder path.')
  await expect(pathInput(page)).toBeVisible()

  await pathInput(page).fill(file)
  await pathInput(page).press('Enter')
  await expect(dialog(page).getByRole('alert')).toHaveText('This path is not a folder.')

  await pathInput(page).fill('projects/demo')
  await pathInput(page).press('Enter')
  await expect(pathInput(page)).toHaveCount(0)
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~', 'projects', 'demo'])

  await enterPath(page, '../demo/sub')
  await expect(pathInput(page)).toHaveCount(0)
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~', 'projects', 'demo', 'sub'])

  await enterPath(page, '/')
  await expect(pathInput(page)).toHaveCount(0)
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['/'])
  await expect(upButton(page)).toBeDisabled()

  await page.keyboard.press('Meta+l')
  await expect(pathInput(page)).toBeFocused()
  await pathInput(page).fill('~/projects/demo')
  await pathInput(page).press('Backspace')
  await expect(pathInput(page)).toHaveValue('~/projects/dem')
  await pathInput(page).fill('~')
  await pathInput(page).press('Enter')
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~'])
  await expect(upButton(page)).toBeEnabled()

  const bar = (await breadcrumbs(page).boundingBox())!
  await page.mouse.click(bar.x + bar.width - 8, bar.y + bar.height / 2)
  await expect(pathInput(page)).toBeFocused()
  await pathInput(page).fill('~/projects')
  await pathInput(page).press('Enter')
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~', 'projects'])
})

test('double-clicking a folder row with a path error banner opens that row', async ({
  anvil,
  page,
  folder
}) => {
  const home = join(folder, 'home')
  await mkdir(join(home, 'alpha'), { recursive: true })
  await mkdir(join(home, 'beta'), { recursive: true })
  await setHome(anvil, home)

  await openExplorer(page)
  await enterPath(page, '~/missing-folder')
  await expect(dialog(page).getByRole('alert')).toHaveText('This folder does not exist.')

  await row(page, 'alpha').dblclick()
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~', 'alpha'])
  await expect(dialog(page).getByRole('alert')).toHaveCount(0)
})

test('keeps keyboard controls after clicking empty space, Up, or breadcrumbs', async ({
  anvil,
  page,
  folder
}) => {
  const home = join(folder, 'home')
  await mkdir(join(home, 'alpha/nested'), { recursive: true })
  await mkdir(join(home, 'beta'), { recursive: true })
  await setHome(anvil, home)

  await openExplorer(page)
  await dialog(page).getByRole('heading', { name: 'Select a folder' }).click()
  await page.keyboard.press('ArrowDown')
  await expect(row(page, 'alpha')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~', 'alpha'])

  const list = (await dialog(page).getByRole('listbox', { name: 'Folder contents' }).boundingBox())!
  await page.mouse.click(list.x + list.width / 2, list.y + list.height - 10)
  await page.keyboard.press('Backspace')
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~'])

  await editPathButton(page).click()
  await expect(pathInput(page)).toBeFocused()
  await dialog(page).getByRole('heading', { name: 'Select a folder' }).click()
  await expect(pathInput(page)).toHaveCount(0)
  await page.keyboard.press('ArrowDown')
  await expect(row(page, 'alpha')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~', 'alpha'])

  await upButton(page).click()
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~'])
  await page.keyboard.press('ArrowDown')
  await expect(row(page, 'alpha')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~', 'alpha'])

  await breadcrumbs(page).getByRole('button', { name: '~', exact: true }).click()
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~'])
  await page.keyboard.press('ArrowDown')
  await expect(row(page, 'alpha')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~', 'alpha'])

  await breadcrumbs(page).getByRole('button', { name: 'alpha', exact: true }).click()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(folderButton(page)).toHaveText('~/alpha')

  await openExplorer(page)
  await upButton(page).click()
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~'])
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(folderButton(page)).toHaveText('~')

  await openExplorer(page)
  await cancelButton(page).focus()
  await page.keyboard.press('ArrowDown')
  await expect(row(page, 'alpha')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~', 'alpha'])
})

test('handles trailing slash in HOME for Up navigation and tilde shortening', async ({
  anvil,
  page,
  folder
}) => {
  const home = join(folder, 'home')
  await mkdir(join(home, 'demo'), { recursive: true })
  await setHome(anvil, `${home}/`)

  await openExplorer(page)
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~'])

  await upButton(page).click()
  await expect(breadcrumbs(page).getByRole('button').last()).toHaveText(folder.split('/').at(-1)!)
  await expect(row(page, 'home')).toBeVisible()

  await row(page, 'home').dblclick()
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~'])
  await selectButton(page).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(folderButton(page)).toHaveText('~')
})

test('filters items, clears filter and selection on navigation, and toggles hidden items', async ({
  anvil,
  page,
  folder
}) => {
  const home = join(folder, 'home')
  const project = join(home, 'project')
  await mkdir(join(project, 'docs'), { recursive: true })
  await mkdir(join(project, 'DocsArchive'), { recursive: true })
  await mkdir(join(project, 'src'), { recursive: true })
  await mkdir(join(project, '.git'), { recursive: true })
  await writeFile(join(project, '.env'), 'SECRET=1')
  await writeFile(join(project, 'doc.md'), 'hi')
  await setHome(anvil, home)

  await openExplorer(page)
  await row(page, 'project').dblclick()
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~', 'project'])
  await expect(showHiddenBox(page)).not.toBeChecked()
  await expect(rows(page)).toHaveText(['docs', 'DocsArchive', 'src', 'doc.md'])

  await showHiddenBox(page).check()
  await expect(rows(page)).toHaveText(['.git', 'docs', 'DocsArchive', 'src', '.env', 'doc.md'])

  await showHiddenBox(page).uncheck()
  await expect(rows(page)).toHaveText(['docs', 'DocsArchive', 'src', 'doc.md'])

  await filterBox(page).fill('DOC')
  await expect(rows(page)).toHaveText(['docs', 'DocsArchive', 'doc.md'])

  await filterBox(page).fill('nothing-matches')
  await expect(rows(page)).toHaveCount(0)
  await expect(dialog(page).getByRole('status')).toHaveText('No items match.')

  await filterBox(page).fill('src')
  await row(page, 'src').click()
  await expect(row(page, 'src')).toHaveAttribute('aria-selected', 'true')
  await row(page, 'src').dblclick()
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~', 'project', 'src'])
  await expect(filterBox(page)).toHaveValue('')
  await expect(dialog(page).getByRole('status')).toHaveText('This folder is empty.')

  await showHiddenBox(page).check()
  await cancelButton(page).click()
  await openExplorer(page)
  await expect(showHiddenBox(page)).not.toBeChecked()
  await row(page, 'project').dblclick()
  await expect(rows(page)).toHaveText(['docs', 'DocsArchive', 'src', 'doc.md'])
})

test('handles empty folders and unreadable folders', async ({ anvil, page, folder }) => {
  const home = join(folder, 'home')
  const hiddenOnly = join(home, 'hidden-only')
  const locked = join(home, 'locked')
  await mkdir(join(hiddenOnly, '.secret'), { recursive: true })
  await mkdir(locked, { recursive: true })
  await setHome(anvil, home)
  await chmod(locked, 0o000)

  try {
    await openExplorer(page)
    await row(page, 'hidden-only').dblclick()
    await expect(dialog(page).getByRole('status')).toHaveText('This folder is empty.')
    await expect(selectButton(page)).toBeEnabled()

    await showHiddenBox(page).check()
    await expect(rows(page)).toHaveText(['.secret'])
    await showHiddenBox(page).uncheck()
    await expect(dialog(page).getByRole('status')).toHaveText('This folder is empty.')

    await upButton(page).click()
    await row(page, 'locked').dblclick()
    await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~', 'locked'])
    await expect(dialog(page).getByRole('alert')).toContainText('cannot read this folder')
    await expect(selectButton(page)).toBeDisabled()

    await page.keyboard.press('Enter')
    await page.keyboard.press('Meta+Enter')
    await expect(dialog(page)).toBeVisible()

    await upButton(page).click()
    await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~'])
    await expect(selectButton(page)).toBeEnabled()

    await row(page, 'hidden-only').dblclick()
    await selectButton(page).click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(folderButton(page)).toHaveText('~/hidden-only')
  } finally {
    await chmod(locked, 0o755)
  }
})

test('supports keyboard navigation, confirmation shortcuts, and cancel paths', async ({
  anvil,
  page,
  folder
}) => {
  const home = join(folder, 'home')
  await mkdir(join(home, 'alpha/nested'), { recursive: true })
  await mkdir(join(home, 'beta'), { recursive: true })
  await writeFile(join(home, 'file.txt'), 'x')
  await setHome(anvil, home)

  await openExplorer(page)
  await expect(filterBox(page)).toBeFocused()

  await page.keyboard.press('ArrowDown')
  await expect(row(page, 'alpha')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowDown')
  await expect(row(page, 'beta')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowDown')
  await expect(row(page, 'beta')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowUp')
  await expect(row(page, 'alpha')).toHaveAttribute('aria-selected', 'true')

  await page.keyboard.press('Enter')
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~', 'alpha'])
  await expect(rows(page)).toHaveText(['nested'])

  await page.keyboard.press('Meta+ArrowUp')
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~'])

  await row(page, 'alpha').dblclick()
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~', 'alpha'])
  await filterBox(page).fill('x')
  await page.keyboard.press('Backspace')
  await expect(filterBox(page)).toHaveValue('')
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~', 'alpha'])
  await page.keyboard.press('Backspace')
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~'])

  await page.keyboard.press('ArrowDown')
  await expect(row(page, 'alpha')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Meta+Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(folderButton(page)).toHaveText('~/alpha')
  await expect(message(page)).toBeFocused()

  await openExplorer(page)
  await row(page, 'nested').dblclick()
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~', 'alpha', 'nested'])
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(folderButton(page)).toHaveText('~/alpha/nested')
  await expect(message(page)).toBeFocused()

  await openExplorer(page)
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~', 'alpha', 'nested'])
  await upButton(page).click()
  await expect(breadcrumbs(page).getByRole('button')).toHaveText(['~', 'alpha'])
  await page.keyboard.press('Meta+Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(folderButton(page)).toHaveText('~/alpha')

  await openExplorer(page)
  await row(page, 'nested').click()
  await selectButton(page).click()
  await expect(folderButton(page)).toHaveText('~/alpha/nested')

  for (const close of [
    () => cancelButton(page).click(),
    () => dialog(page).getByRole('button', { name: 'Close folder explorer' }).click(),
    () => page.mouse.click(5, 5),
    () => page.keyboard.press('Escape')
  ]) {
    await openExplorer(page)
    await upButton(page).click()
    await close()
    await expect(dialog(page)).toHaveCount(0)
    await expect(folderButton(page)).toHaveText('~/alpha/nested')
    await expect(message(page)).toBeFocused()
  }
})

test('closes without changing the session folder when a close confirmation opens', async ({
  anvil,
  page,
  claude,
  folder
}) => {
  await startConversation(anvil, page, claude, folder)
  await page.locator('.sidebar .add').click()
  await expect(folderButton(page)).toHaveText('Select a folder')

  await openExplorer(page)
  await anvil.evaluate(({ app }) => void setTimeout(() => app.quit()))
  await expect(closeQuestion(page)).toBeVisible()
  await expect(dialog(page)).toHaveCount(0)
  await closeQuestion(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(closeQuestion(page)).toHaveCount(0)
  await expect(dialog(page)).toHaveCount(0)
  await expect(folderButton(page)).toHaveText('Select a folder')
})

test('matches all seven themes and updates immediately while open', async ({
  anvil,
  page,
  folder
}) => {
  const home = join(folder, 'home')
  await mkdir(join(home, 'src'), { recursive: true })
  await writeFile(join(home, 'README.md'), 'hi')
  await setHome(anvil, home)

  await openExplorer(page)
  await expect(dialog(page)).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(dialog(page)).toHaveCSS('background-color', 'rgb(31, 34, 35)')
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(dialog(page)).toHaveCSS('background-color', 'rgb(255, 255, 255)')

  const themes = [
    ['light', 'rgb(255, 255, 255)', 'rgb(43, 46, 52)', 'rgb(37, 99, 235)', 'rgb(255, 255, 255)'],
    ['dark', 'rgb(31, 34, 35)', 'rgb(239, 239, 239)', 'rgb(239, 239, 239)', 'rgb(25, 25, 25)'],
    ['solarized-light', 'rgb(238, 232, 213)', 'rgb(101, 123, 131)', 'rgb(38, 139, 210)', 'rgb(253, 246, 227)'],
    ['solarized-dark', 'rgb(7, 54, 66)', 'rgb(131, 148, 150)', 'rgb(38, 139, 210)', 'rgb(253, 246, 227)'],
    ['nord', 'rgb(59, 66, 82)', 'rgb(216, 222, 233)', 'rgb(136, 192, 208)', 'rgb(46, 52, 64)'],
    ['dracula', 'rgb(33, 34, 44)', 'rgb(248, 248, 242)', 'rgb(189, 147, 249)', 'rgb(40, 42, 54)']
  ] as const

  for (const [value, raised, text, main, onMain] of themes) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme
    }, value)
    await expect(dialog(page)).toHaveCSS('background-color', raised)
    await expect(dialog(page)).toHaveCSS('color', text)
    await expect(selectButton(page)).toHaveCSS('background-color', main)
    await expect(selectButton(page)).toHaveCSS('color', onMain)
    const dimmed = await row(page, 'README.md').evaluate((el) => getComputedStyle(el).color)
    expect(dimmed).not.toBe(text)
  }

  await cancelButton(page).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await settings(page).getByRole('button', { name: 'Appearance', exact: true }).click()
  await settings(page).getByRole('combobox', { name: 'Theme' }).selectOption('Nord')
  await page.keyboard.press('Escape')
  await openExplorer(page)
  await expect(dialog(page)).toHaveCSS('background-color', 'rgb(59, 66, 82)')
})

test('first message runs agent in chosen folder, names workspace, and new sessions inherit folder', async ({
  anvil,
  page,
  claude,
  claudes,
  folder
}) => {
  const home = join(folder, 'home')
  const project = join(home, 'demo-app')
  await mkdir(project, { recursive: true })
  await setHome(anvil, home)

  const sendButton = page.getByRole('button', { name: 'Send' })
  await message(page).fill('Build feature')
  await expect(sendButton).toBeDisabled()

  await openExplorer(page)
  await row(page, 'demo-app').click()
  await selectButton(page).click()
  await expect(folderButton(page)).toHaveText('~/demo-app')
  await expect(sendButton).toBeEnabled()

  await sendButton.click()
  await expect.poll(() => claude.starts.length).toBe(1)
  expect(claude.starts[0].cwd).toBe(project)
  await expect(page.locator('button[aria-label^="Sessions in"] + button .sidebar-text')).toHaveText(['demo-app'])

  const next = new FakeClaude('conversation-2')
  claudes.push(next)
  await page.keyboard.press('Meta+t')
  await expect(folderButton(page)).toHaveText('~/demo-app')
  await sendPrompt(page, next, 'Second task')
  expect(next.starts[0].cwd).toBe(project)
})
