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
const frontTab = (page: Page) => page.locator('.tab-name[aria-current="true"] .tab-title')
const tabs = (page: Page) => page.locator('.tab-title')
const message = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const none = 'No sessions or workspaces match.'

async function openSearch(page: Page) {
  await page.keyboard.press('Meta+k')
  await expect(field(page)).toBeFocused()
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
})
