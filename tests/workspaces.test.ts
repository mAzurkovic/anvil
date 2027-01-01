import type { Page } from '@playwright/test'
import { basename, join } from 'node:path'
import {
  chooseInFolderWindow,
  confirmClose,
  expect,
  isRunning,
  sendPrompt,
  startConversation,
  startIn,
  startNext,
  test
} from './anvil'

const sidebar = (page: Page) => page.getByRole('navigation', { name: 'Workspaces' })
const addWorkspace = (page: Page) => page.locator('.sidebar .add')
const names = (page: Page) => page.locator('button[aria-label^="Sessions in"] + button .sidebar-text')
const arrow = (page: Page, name: string) =>
  page.getByRole('button', { name: `Sessions in ${name}`, exact: true })
const sessionList = (page: Page, name: string) => page.getByRole('group', { name, exact: true })
const sessionNames = (page: Page) => page.locator('.sidebar-sessions .sidebar-text')
const nameField = (page: Page) => page.getByRole('textbox', { name: 'Workspace name' })
const sessionField = (page: Page) => page.getByRole('textbox', { name: 'Session name' })
const pencil = (page: Page, title: string) =>
  page.getByRole('button', { name: `Rename ${title}`, exact: true })
const titles = (page: Page) => page.locator('.tab-title')
const frontTab = (page: Page) => page.locator('.tab-name[aria-current="true"] .tab-title')
const frontRow = (page: Page) => page.locator('.sidebar-name[aria-current="true"]')
const message = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const visible = (page: Page, selector: string) => page.locator(selector).filter({ visible: true })
const colors = (page: Page) =>
  page
    .locator('.color')
    .evaluateAll((squares) => squares.map((square) => getComputedStyle(square).backgroundColor))

const teal = 'rgb(0, 224, 184)'
const violet = 'rgb(124, 77, 255)'
const pink = 'rgb(255, 46, 147)'
const lime = 'rgb(126, 217, 0)'
const blue = 'rgb(10, 132, 255)'

async function choose(page: Page, name: string, item: string) {
  await page.getByRole('button', { name: `Options for ${name}`, exact: true }).click()
  await page.locator('.menu:popover-open').getByRole('button', { name: item, exact: true }).click()
}

test('starts with one workspace, and its first prompt gives it the name of the folder', async ({ anvil, page, claude, folder }) => {
  await expect(names(page)).toHaveText(['New workspace'])
  await expect(sessionNames(page)).toHaveText(['New session'])
  await expect(page.getByRole('button', { name: 'Select a folder' })).toBeVisible()
  expect((await page.locator('.sidebar').boundingBox())!.width).toBe(296)
  await chooseInFolderWindow(anvil, [folder])
  await page.getByRole('button', { name: 'Select a folder' }).click()
  await expect(page.getByRole('button', { name: folder })).toBeVisible()
  await expect(names(page)).toHaveText(['New workspace'])
  await sendPrompt(page, claude, 'Hello')
  await expect(names(page)).toHaveText([basename(folder)])
  await expect(sessionNames(page)).toHaveText(['Hello'])
})

test.describe('new workspace', () => {
  test.beforeEach(({ anvil, page, claude, folder }) => startConversation(anvil, page, claude, folder))

  test('opens at the end with no folder, its sessions shown and the focus in its prompt box', async ({ page, folder }) => {
    await addWorkspace(page).click()
    await expect(names(page)).toHaveText([basename(folder), 'New workspace'])
    await expect(sessionNames(page)).toHaveText(['Hello', 'New session'])
    await expect(titles(page)).toHaveText(['New session'])
    await expect(page.getByRole('button', { name: 'Select a folder' })).toBeVisible()
    await expect(message(page)).toBeFocused()
  })
})

test.describe('sidebar', () => {
  test.beforeEach(({ anvil, page, claude, folder }) => startConversation(anvil, page, claude, folder))

  test('hides and shows the sessions and keeps the session in front', async ({ anvil, page, claudes, folder }) => {
    const name = basename(folder)
    await startNext(page, claudes, 'Second')
    await expect(frontRow(page).locator('.sidebar-text')).toHaveText('Second')
    await expect(frontRow(page).locator('..')).toHaveCSS('background-color', 'rgb(228, 229, 231)')
    await expect(sidebar(page).getByRole('button', { name: /^Close (Hello|Second)$/ })).toHaveCount(1)
    await arrow(page, name).click()
    await expect(sessionList(page, name)).toHaveCount(0)
    await expect(arrow(page, name)).toHaveAttribute('aria-expanded', 'false')
    await expect(frontRow(page)).toHaveText(`${name}2`)
    await expect(frontTab(page)).toHaveText('Second')
    await choose(page, name, 'Rename')
    await expect(nameField(page).locator('..')).toHaveCSS('background-color', 'rgb(228, 229, 231)')
    await expect(page.locator('.count')).toHaveText('2')
    await nameField(page).press('Escape')
    await startIn(anvil, page, claudes, join(folder, 'api'), 'Other')
    await expect(frontRow(page).locator('.sidebar-text')).toHaveText('Other')
    await arrow(page, name).click()
    await expect(sessionNames(page)).toHaveText(['Hello', 'Second', 'Other'])
    await expect(frontTab(page)).toHaveText('Other')
  })

  test('opens a new session, or the unsent one, at the end of any workspace', async ({ anvil, page, claudes, folder }) => {
    const name = basename(folder)
    await startIn(anvil, page, claudes, join(folder, 'api'), 'Other')
    await choose(page, name, 'New session')
    await expect(sessionNames(page)).toHaveText(['Hello', 'New session', 'Other'])
    await expect(titles(page)).toHaveText(['Hello', 'New session'])
    await expect(frontRow(page)).toHaveText('New session')
    await expect(page.getByRole('button', { name: folder, exact: true })).toBeVisible()
    await expect(message(page)).toBeFocused()
    await sessionNames(page).first().click()
    await expect(frontTab(page)).toHaveText('Hello')
    await choose(page, name, 'New session')
    await expect(frontTab(page)).toHaveText('New session')
    await expect(sessionNames(page)).toHaveCount(3)
    await sidebar(page).getByRole('button', { name: 'Close New session' }).click()
    await expect(frontTab(page)).toHaveText('Hello')
    await page.locator('.compose').click()
    await expect(message(page)).toBeFocused()
    await expect(sessionNames(page)).toHaveText(['Hello', 'New session', 'Other'])
  })
})

test.describe('sessions of a workspace', () => {
  test.beforeEach(({ anvil, page, claude, folder }) => startConversation(anvil, page, claude, folder))

  test('are the only ones in the tab bar and for its shortcuts', async ({ anvil, page, claudes, folder }) => {
    await page.keyboard.press('Meta+t')
    await expect(titles(page)).toHaveText(['Hello', 'New session'])
    const api = join(folder, 'api')
    await startIn(anvil, page, claudes, api, 'Other')
    await page.keyboard.press('Meta+t')
    await expect(titles(page)).toHaveText(['Other', 'New session'])
    await expect(page.getByRole('button', { name: api })).toBeVisible()
    await page.locator('.tab-name').first().click()
    await page.locator('.tabs .add').click()
    await expect(frontTab(page)).toHaveText('New session')
    await expect(titles(page)).toHaveCount(2)
    await page.keyboard.press('Meta+1')
    await expect(frontTab(page)).toHaveText('Other')
    await expect(sessionNames(page)).toHaveText(['Hello', 'New session', 'Other', 'New session'])
  })
})

test.describe('name', () => {
  test('changes with Enter or a click outside, and stays with Escape or no text', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    const name = basename(folder)
    await choose(page, name, 'Rename')
    await expect(nameField(page)).toBeFocused()
    await expect(nameField(page)).toHaveValue(name)
    await expect(page.locator('.color')).toBeVisible()
    await page.keyboard.type('  Web client ')
    await nameField(page).dispatchEvent('keydown', { key: 'Enter', isComposing: true })
    await page.waitForTimeout(200)
    await expect(nameField(page)).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(names(page)).toHaveText(['Web client'])
    await expect(message(page)).toBeFocused()

    await choose(page, 'Web client', 'Rename')
    await nameField(page).fill('Billing')
    await page.locator('.messages').click()
    await expect(names(page)).toHaveText(['Billing'])

    await choose(page, 'Billing', 'Rename')
    await nameField(page).fill('Other')
    await nameField(page).press('Escape')
    await expect(nameField(page)).toHaveCount(0)
    await page.waitForTimeout(200)
    await expect(names(page)).toHaveText(['Billing'])

    await choose(page, 'Billing', 'Rename')
    await nameField(page).fill('   ')
    await nameField(page).press('Enter')
    await expect(nameField(page)).toHaveCount(0)
    await page.waitForTimeout(200)
    await expect(names(page)).toHaveText(['Billing'])
  })
})

test.describe('color', () => {
  const swatches = (page: Page) =>
    page.getByRole('group', { name: 'Color', exact: true }).locator('[aria-pressed]')
  const swatch = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

  test('changes in the open menu, while the session in front and Claude continue', async ({ anvil, page, claude, claudes, folder }) => {
    await startConversation(anvil, page, claude, folder)
    await startIn(anvil, page, claudes, join(folder, 'api'), 'Other')
    await page.getByRole('button', { name: `Options for ${basename(folder)}`, exact: true }).click()
    expect(
      await swatches(page).evaluateAll((buttons) =>
        buttons.map((button) => [button.ariaLabel, getComputedStyle(button).backgroundColor])
      )
    ).toEqual([['Teal', teal], ['Violet', violet], ['Pink', pink], ['Lime', lime], ['Blue', blue]])
    await expect(swatch(page, 'Teal')).toHaveAttribute('aria-pressed', 'true')
    for (const { name, color } of [{ name: 'Pink', color: pink }, { name: 'Violet', color: violet }]) {
      await swatch(page, name).click()
      await expect.poll(() => colors(page)).toEqual([color, violet])
      await expect(swatch(page, name)).toBeVisible()
      await expect(swatch(page, name)).toHaveCSS('box-shadow', /rgb\(43, 46, 52\)/)
      await expect(swatches(page).and(page.locator('[aria-pressed="true"]'))).toHaveCount(1)
      await expect(swatch(page, name)).toHaveAttribute('aria-pressed', 'true')
    }
    await expect(frontTab(page)).toHaveText('Other')
    claude.answer('Still here')
    await names(page).first().click()
    await expect(visible(page, '.answer')).toHaveText(['Still here'])
    expect(claude.promptsBeforeStop).toEqual([])
  })
})

test('moves a workspace up and down, and keeps the order after a reload', async ({ anvil, page, claudes, folder }) => {
  for (const name of ['a', 'b', 'c']) await startIn(anvil, page, claudes, join(folder, name), name)
  await choose(page, 'c', 'Move up')
  await expect(names(page)).toHaveText(['a', 'c', 'b'])
  await expect(message(page).filter({ visible: true })).toBeFocused()
  await choose(page, 'a', 'Move down')
  await expect(names(page)).toHaveText(['c', 'a', 'b'])
  await expect(frontTab(page)).toHaveText('c')
  const item = (name: string) => page.locator('.menu:popover-open').getByRole('button', { name, exact: true })
  await page.getByRole('button', { name: 'Options for c', exact: true }).click()
  await expect(item('Move up')).toBeDisabled()
  await expect(item('Move down')).toBeEnabled()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Options for b', exact: true }).click()
  await expect(item('Move up')).toBeEnabled()
  await expect(item('Move down')).toBeDisabled()
  await page.reload()
  await expect(names(page)).toHaveText(['c', 'a', 'b'])
})

test.describe('close', () => {
  test.beforeEach(({ anvil, page, claude, folder }) => startConversation(anvil, page, claude, folder))

  test('stops the Claude processes of all its sessions and no others', async ({ anvil, page, claude, claudes, folder }) => {
    const second = await startNext(page, claudes, 'Second')
    second.askToRun('a', 'Bash', { command: 'ls' })
    await expect(page.locator('.approval')).toHaveCount(1)
    const other = await startIn(anvil, page, claudes, join(folder, 'api'), 'Other')
    await choose(page, basename(folder), 'Close')
    await confirmClose(page)
    await expect(names(page)).toHaveText(['api'])
    await expect(frontTab(page)).toHaveText('Other')
    await expect(message(page)).toBeFocused()
    for (const { starts } of [claude, second]) {
      await expect.poll(() => isRunning(starts[0].pid)).toBe(false)
    }
    other.answer('Still here')
    await expect(visible(page, '.answer')).toHaveText(['Still here'])
  })

  test('brings the workspace below to the front, or else the one above, with its last session', async ({ anvil, page, claudes, folder }) => {
    await startNext(page, claudes, 'Second')
    await sessionNames(page).first().click()
    await expect(frontTab(page)).toHaveText('Hello')
    await startIn(anvil, page, claudes, join(folder, 'b'), 'In b')
    await startIn(anvil, page, claudes, join(folder, 'c'), 'In c')
    await names(page).nth(1).click()
    await expect(titles(page)).toHaveText(['In b'])
    await choose(page, 'b', 'Close')
    await confirmClose(page)
    await expect(titles(page)).toHaveText(['In c'])
    await expect(message(page)).toBeFocused()
    await page.keyboard.press('Meta+w')
    await confirmClose(page)
    await expect(names(page)).toHaveText([basename(folder)])
    await expect(frontTab(page)).toHaveText('Hello')
    await expect(message(page)).toBeFocused()
  })

  test('replaces the only workspace with a new one that has the folder of the session in front', async ({ page, claude, folder }) => {
    await message(page).fill('Unsent')
    await choose(page, basename(folder), 'Close')
    await confirmClose(page)
    await expect(names(page)).toHaveText(['New workspace'])
    await expect(titles(page)).toHaveText(['New session'])
    await expect(page.getByRole('button', { name: folder })).toBeVisible()
    await expect(message(page)).toHaveValue('')
    await expect(message(page)).toBeFocused()
    await expect.poll(() => isRunning(claude.starts[0].pid)).toBe(false)
  })
})

test('a reload keeps the workspaces, the session in front and the work', async ({ anvil, page, claude, claudes, folder }) => {
  await startConversation(anvil, page, claude, folder)
  const name = basename(folder)
  await startIn(anvil, page, claudes, join(folder, 'api'), 'Other')
  await choose(page, 'api', 'Rename')
  await nameField(page).fill('Renamed')
  await nameField(page).press('Enter')
  await expect(names(page)).toHaveText([name, 'Renamed'])
  await page.getByRole('button', { name: 'Options for Renamed' }).click()
  await page.getByRole('button', { name: 'Blue', exact: true }).click()
  await expect.poll(() => colors(page)).toEqual([teal, blue])
  await page.keyboard.press('Escape')
  await pencil(page, 'Other').click()
  await sessionField(page).fill('Invoices')
  await sessionField(page).press('Enter')
  await names(page).first().click()
  await arrow(page, name).click()
  await expect(sessionNames(page)).toHaveText(['Invoices'])
  await page.reload()
  await expect(names(page)).toHaveText([name, 'Renamed'])
  await expect(sessionNames(page)).toHaveText(['Hello', 'Invoices'])
  expect(await colors(page)).toEqual([teal, blue])
  await expect(titles(page)).toHaveText(['Hello'])
  claude.answer('After')
  await expect(visible(page, '.answer')).toHaveText(['After'])
  await names(page).last().click()
  await page.keyboard.press('Meta+t')
  await expect(page.getByRole('button', { name: join(folder, 'api') })).toBeVisible()
})
