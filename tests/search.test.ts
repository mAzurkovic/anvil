import type { ElectronApplication, Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import {
  chooseInFolderWindow,
  expect,
  FakeClaude,
  sendPrompt,
  startConversation,
  test
} from './anvil'

const search = (page: Page) => page.getByRole('dialog', { name: 'Search' })
const field = (page: Page) => page.getByRole('combobox', { name: 'Search sessions and workspaces' })
const results = (page: Page) => page.getByRole('option')
const names = (page: Page) => page.locator('.result-name')
const selected = (page: Page) => page.getByRole('option', { selected: true }).locator('.result-name')
const frontTab = (page: Page) => page.locator('.tab-name[aria-current="true"] .tab-title')
const tabs = (page: Page) => page.locator('.tab-title')
const message = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const none = 'No sessions or workspaces match.'

async function openSearch(page: Page) {
  await page.keyboard.press('Meta+k')
  await expect(field(page)).toBeFocused()
}

async function renameFront(page: Page, name: string) {
  await page.locator('.rename').click()
  await page.getByRole('textbox', { name: 'Session name' }).fill(name)
  await page.keyboard.press('Enter')
  await expect(frontTab(page)).toHaveText(name)
}

async function startNext(page: Page, claudes: FakeClaude[], text: string) {
  const claude = new FakeClaude(`conversation-${claudes.length + 1}`)
  claudes.push(claude)
  await page.keyboard.press('Meta+t')
  await expect(frontTab(page)).toHaveText('New session')
  await sendPrompt(page, claude, text)
  claude.begin()
  await expect(frontTab(page)).toHaveText(text)
  return claude
}

async function startIn(
  anvil: ElectronApplication,
  page: Page,
  claudes: FakeClaude[],
  folder: string,
  text: string
) {
  await mkdir(folder)
  await page.getByRole('button', { name: 'New workspace', exact: true }).click()
  await expect(tabs(page)).toHaveText(['New session'])
  await chooseInFolderWindow(anvil, [folder])
  await page.locator('button.folder').filter({ visible: true }).click()
  await expect(page.getByRole('button', { name: folder })).toBeVisible()
  const claude = new FakeClaude(`conversation-${claudes.length + 1}`)
  claudes.push(claude)
  await sendPrompt(page, claude, text)
  claude.begin()
  return claude
}

test.describe('open and close', () => {
  test.beforeEach(async ({ page }) => {
    await expect(message(page)).toBeVisible()
    await message(page).fill('Unsent')
  })

  test('the button above the workspaces opens search, also with a double click', async ({ page }) => {
    const button = page.getByRole('button', { name: 'Search ⌘K' })
    const title = page.locator('.sidebar-title')
    expect((await button.boundingBox())!.y).toBeLessThan((await title.boundingBox())!.y)
    await button.dblclick()
    await expect(field(page)).toBeFocused()
    await expect(field(page)).toHaveValue('')
    await expect(field(page)).toHaveAttribute('placeholder', 'Search sessions and workspaces')
  })

  test('a held Enter on the button opens search and no result', async ({ page }) => {
    await page.getByRole('button', { name: 'Search ⌘K' }).focus()
    await page.keyboard.down('Enter')
    await expect(field(page)).toBeFocused()
    await page.keyboard.down('Enter')
    await page.waitForTimeout(300)
    await expect(search(page)).toBeVisible()
  })

  test('Command-K opens search when the sidebar is hidden', async ({ page }) => {
    await page.getByRole('button', { name: 'Hide sidebar' }).click()
    await openSearch(page)
  })

  for (const [way, close] of [
    ['Command-K', (page: Page) => page.keyboard.press('Meta+k')],
    ['Escape', (page: Page) => page.keyboard.press('Escape')],
    ['a click outside', (page: Page) => page.mouse.click(5, 5)]
  ] as const) {
    test(`${way} closes search and keeps the session and its text`, async ({ page }) => {
      await openSearch(page)
      await page.keyboard.type('new')
      await close(page)
      await expect(search(page)).toHaveCount(0)
      await expect(message(page)).toBeFocused()
      await expect(message(page)).toHaveValue('Unsent')
      await openSearch(page)
      await expect(field(page)).toHaveValue('')
    })
  }

  test('a click between the parts of the window keeps the focus in the text field', async ({ page }) => {
    await openSearch(page)
    await page.keyboard.type('zzz')
    await page.getByText(none).click()
    await expect(field(page)).toBeFocused()
  })
})

test.describe('with sessions in two workspaces', () => {
  const first = 'Token service'
  const second = 'Invoices'

  test.beforeEach(async ({ anvil, page, claude, claudes, folder }) => {
    await mkdir(join(folder, first))
    await startConversation(anvil, page, claude, join(folder, first))
    await startIn(anvil, page, claudes, join(folder, second), 'Fix token limits')
    await page.locator('.sidebar-name').filter({ hasText: 'Hello' }).click()
    await expect(frontTab(page)).toHaveText('Hello')
    await startNext(page, claudes, 'Rotate refresh tokens')
  })

  test('shows all workspaces, then all sessions, in the order of the sidebar', async ({ page }) => {
    await page.keyboard.press('Meta+t')
    await expect(frontTab(page)).toHaveText('New session')
    await page.getByRole('button', { name: `Sessions in ${second}` }).click()
    await openSearch(page)
    await expect(names(page)).toHaveText([
      first, second, 'Hello', 'Rotate refresh tokens', 'New session', 'Fix token limits'
    ])
    await expect(page.locator('.result-detail')).toHaveText([
      'Workspace', 'Workspace', first, first, first, second
    ])
    await expect(results(page).getByRole('img', { name: 'Claude Code' })).toHaveCount(4)
    await expect(results(page).locator('.color')).toHaveCount(2)
    const lefts = await names(page).evaluateAll((all) =>
      all.map((name) => name.getBoundingClientRect().left)
    )
    expect(new Set(lefts).size).toBe(1)
  })

  test('finds a part of a name in any case, and only in names', async ({ page }) => {
    await openSearch(page)
    for (const [text, found] of [
      ['  TOKEN ', [first, 'Rotate refresh tokens', 'Fix token limits']],
      ['refresh tok', ['Rotate refresh tokens']],
      ['invoice', [second]],
      ['   ', [first, second, 'Hello', 'Rotate refresh tokens', 'Fix token limits']],
      ['tokens refresh', []]
    ] as const) {
      await field(page).fill(text)
      await expect(names(page)).toHaveText([...found])
      await expect(page.getByText(none)).toHaveCount(found.length ? 0 : 1)
    }
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(search(page)).toBeVisible()
  })

  test('finds an accented name in each form of its characters', async ({ page }) => {
    await renameFront(page, 'Cafe\u0301 menu')
    await openSearch(page)
    await field(page).fill('caf\u00e9')
    await expect(names(page)).toHaveCount(1)
  })

  test('the keys move the selection and stop at the ends, and typing selects the first result', async ({ page }) => {
    await openSearch(page)
    await expect(selected(page)).toHaveText(first)
    await page.keyboard.press('ArrowUp')
    await expect(selected(page)).toHaveText(first)
    await page.keyboard.press('ArrowDown')
    await expect(selected(page)).toHaveText(second)
    const option = page.getByRole('dialog').getByRole('option', { selected: true })
    await expect(field(page)).toHaveAttribute('aria-activedescendant', (await option.getAttribute('id'))!)
    await expect(option).toHaveCSS('background-color', 'rgb(244, 244, 245)')
    for (let press = 0; press < 6; press++) await page.keyboard.press('ArrowDown')
    await expect(selected(page)).toHaveText('Fix token limits')
    await page.keyboard.type('t')
    await expect(selected(page)).toHaveText(first)
  })

  test('Enter opens a session of a collapsed workspace, which stays collapsed', async ({ page }) => {
    await message(page).fill('Unsent')
    const arrow = page.getByRole('button', { name: `Sessions in ${second}` })
    await arrow.click()
    await openSearch(page)
    await page.keyboard.type('limits')
    await field(page).dispatchEvent('keydown', { key: 'Enter', isComposing: true })
    await expect(search(page)).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(frontTab(page)).toHaveText('Fix token limits')
    await expect(search(page)).toHaveCount(0)
    await expect(message(page)).toBeFocused()
    await expect(message(page)).toHaveValue('')
    await expect(arrow).toHaveAttribute('aria-expanded', 'false')
    await openSearch(page)
    await page.keyboard.type('rotate')
    await page.keyboard.press('Enter')
    await expect(frontTab(page)).toHaveText('Rotate refresh tokens')
    await expect(message(page)).toHaveValue('Unsent')
  })

  test('a click opens a session, and a workspace opens its last session', async ({ page }) => {
    await openSearch(page)
    await results(page).filter({ hasText: 'Fix token limits' }).click()
    await expect(frontTab(page)).toHaveText('Fix token limits')
    await expect(message(page)).toBeFocused()
    await openSearch(page)
    await results(page).filter({ hasText: 'Workspace' }).first().click()
    await expect(frontTab(page)).toHaveText('Rotate refresh tokens')
    await expect(message(page)).toBeFocused()
  })

  test('the session in front gets the focus when the user opens it', async ({ page }) => {
    await openSearch(page)
    await page.keyboard.type('rotate')
    await page.keyboard.press('Enter')
    await expect(search(page)).toHaveCount(0)
    await expect(frontTab(page)).toHaveText('Rotate refresh tokens')
    await expect(message(page)).toBeFocused()
  })

  test('a held Enter opens a session and does not send its unsent text', async ({ page, claudes }) => {
    await message(page).fill('Unsent')
    await openSearch(page)
    await page.keyboard.type('rotate')
    await page.keyboard.down('Enter')
    await expect(message(page)).toBeFocused()
    await page.keyboard.down('Enter')
    await page.waitForTimeout(300)
    await expect(message(page)).toHaveValue('Unsent')
    expect(claudes.at(-1)!.prompts).toHaveLength(1)
  })

  for (const name of ['New session', 'Send']) {
    test(`a double click outside, above "${name}", only closes search`, async ({ page, claudes }) => {
      await message(page).fill('Unsent')
      const box = (await page.getByRole('button', { name, exact: true }).first().boundingBox())!
      await openSearch(page)
      await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
      await expect(search(page)).toHaveCount(0)
      await page.waitForTimeout(300)
      await expect(tabs(page)).toHaveText(['Hello', 'Rotate refresh tokens'])
      await expect(frontTab(page)).toHaveText('Rotate refresh tokens')
      await expect(message(page)).toHaveValue('Unsent')
      expect(claudes.at(-1)!.prompts).toHaveLength(1)
    })
  }

  test('shortcuts work immediately after Escape', async ({ page }) => {
    for (let time = 0; time < 10; time++) {
      await openSearch(page)
      await page.keyboard.press('Escape')
    }
    await page.keyboard.press('Meta+1')
    await expect(frontTab(page)).toHaveText('Hello')
  })

  test('the other shortcuts do nothing while search is open', async ({ page }) => {
    await openSearch(page)
    for (const key of ['t', 'w', '1']) await page.keyboard.press(`Meta+${key}`)
    await page.waitForTimeout(300)
    await expect(field(page)).toBeFocused()
    await expect(tabs(page)).toHaveText(['Hello', 'Rotate refresh tokens'])
    await expect(frontTab(page)).toHaveText('Rotate refresh tokens')
    await page.keyboard.press('Escape')
    await expect(message(page)).toBeFocused()
    await page.keyboard.press('Meta+1')
    await expect(frontTab(page)).toHaveText('Hello')
  })

  test('a state changes immediately while search is open', async ({ page, claude }) => {
    await openSearch(page)
    const hello = results(page).filter({ hasText: 'Hello' })
    await expect(hello.getByRole('img', { name: 'Working' })).toBeVisible()
    claude.answer('Hi')
    await expect(hello.getByRole('img', { name: 'Ready' })).toBeVisible()
  })

  test('a name changes immediately while search is open', async ({ page }) => {
    await openSearch(page)
    const id = (await results(page).last().getAttribute('id'))!.replace('result-', '')
    await page.evaluate((id) => window.anvil.renameSession(id, 'Other name'), id)
    await expect(names(page).last()).toHaveText('Other name')
  })
})

test('a long name ends with dots, and the list scrolls to the selected result', async ({ anvil, page, claude, folder }) => {
  await startConversation(anvil, page, claude, folder)
  const long = 'A long name '.repeat(20).trim()
  await renameFront(page, long)
  await anvil.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(900, 250))
  await page.keyboard.press('Meta+t')
  await expect(frontTab(page)).toHaveText('New session')
  await openSearch(page)
  const name = names(page).filter({ hasText: long })
  await expect(name).toHaveCSS('text-overflow', 'ellipsis')
  expect(await name.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
  await expect(results(page).last()).not.toBeInViewport({ ratio: 1 })
  for (let press = 0; press < 2; press++) await page.keyboard.press('ArrowDown')
  await expect(selected(page)).toHaveText('New session')
  await expect(results(page).last()).toBeInViewport({ ratio: 1 })
})
