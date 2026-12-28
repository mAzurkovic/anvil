import type { ElectronApplication, Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import {
  chooseInFolderWindow,
  expect,
  FakeClaude,
  isRunning,
  sendPrompt,
  startConversation,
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
const titles = (page: Page) => page.locator('.tab-title')
const frontTab = (page: Page) => page.locator('.tab-name[aria-current="true"] .tab-title')
const frontRow = (page: Page) => page.locator('.sidebar-name[aria-current="true"]')
const message = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const visible = (page: Page, selector: string) => page.locator(selector).filter({ visible: true })
const colors = (page: Page) =>
  page
    .locator('.color')
    .evaluateAll((squares) => squares.map((square) => getComputedStyle(square).backgroundColor))

const teal = 'rgb(15, 122, 116)'
const indigo = 'rgb(74, 87, 196)'
const plum = 'rgb(160, 58, 126)'
const olive = 'rgb(106, 118, 27)'
const blue = 'rgb(31, 111, 178)'

async function choose(page: Page, name: string, item: 'Rename' | 'Close') {
  await page.getByRole('button', { name: `Options for ${name}`, exact: true }).click()
  await page.getByRole('button', { name: item, exact: true }).click()
}

async function startIn(
  anvil: ElectronApplication,
  page: Page,
  claudes: FakeClaude[],
  folder: string,
  text: string
) {
  await mkdir(folder, { recursive: true })
  await addWorkspace(page).click()
  await expect(titles(page)).toHaveText(['New session'])
  const claude = new FakeClaude(`conversation-${claudes.length + 1}`)
  claudes.push(claude)
  await chooseInFolderWindow(anvil, [folder])
  await page.locator('button.folder').filter({ visible: true }).click()
  await expect(page.getByRole('button', { name: folder })).toBeVisible()
  await sendPrompt(page, claude, text)
  claude.begin()
  await expect(titles(page)).toHaveText([text])
  return claude
}

async function startNext(page: Page, claudes: FakeClaude[], text: string) {
  const claude = new FakeClaude(`conversation-${claudes.length + 1}`)
  claudes.push(claude)
  const count = await titles(page).count()
  await page.keyboard.press('Meta+t')
  await expect(titles(page)).toHaveCount(count + 1)
  await expect(frontTab(page)).toHaveText('New session')
  await sendPrompt(page, claude, text)
  claude.begin()
  await expect(frontTab(page)).toHaveText(text)
  return claude
}

test('starts with one workspace, and its first prompt gives it the name of the folder', async ({ anvil, page, claude, folder }) => {
  await expect(names(page)).toHaveText(['New workspace'])
  await expect(sessionNames(page)).toHaveText(['New session'])
  await expect(page.getByRole('button', { name: 'Select a folder' })).toBeVisible()
  expect((await sidebar(page).boundingBox())!.width).toBe(296)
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

  test('is the unused one, with its text, folder and name, when there is one', async ({ anvil, page, folder }) => {
    await addWorkspace(page).click()
    await chooseInFolderWindow(anvil, ['/code/api'])
    await page.getByRole('button', { name: 'Select a folder' }).click()
    await expect(page.getByRole('button', { name: '/code/api' })).toBeVisible()
    await message(page).fill('Unsent')
    await choose(page, 'New workspace', 'Rename')
    await nameField(page).fill('Later')
    await nameField(page).press('Enter')
    await names(page).first().click()
    await expect(titles(page)).toHaveText(['Hello'])
    for (let count = 0; count < 2; count++) {
      await addWorkspace(page).click()
      await expect(titles(page)).toHaveText(['New session'])
      await expect(message(page)).toHaveValue('Unsent')
      await expect(message(page)).toBeFocused()
      await expect(page.getByRole('button', { name: '/code/api' })).toBeVisible()
      await expect(names(page)).toHaveText([basename(folder), 'Later'])
    }
  })

  test('gets the first color that the fewest workspaces use', async ({ anvil, page, claudes, folder }) => {
    for (let number = 2; number <= 6; number++) {
      await startIn(anvil, page, claudes, join(folder, `w${number}`), `Session ${number}`)
    }
    expect(await colors(page)).toEqual([teal, indigo, plum, olive, blue, teal])
    await choose(page, 'w3', 'Close')
    await expect(names(page)).toHaveCount(5)
    await addWorkspace(page).click()
    await expect(names(page)).toHaveCount(6)
    expect(await colors(page)).toEqual([teal, indigo, olive, blue, teal, plum])
  })
})

test.describe('sidebar', () => {
  test.beforeEach(({ anvil, page, claude, folder }) => startConversation(anvil, page, claude, folder))

  test('hides and shows the sessions and keeps the session in front', async ({ anvil, page, claudes, folder }) => {
    const name = basename(folder)
    await startNext(page, claudes, 'Second')
    await expect(frontRow(page)).toHaveText('Second')
    await expect(frontRow(page).locator('..')).toHaveCSS('background-color', 'rgb(244, 244, 245)')
    await expect(sidebar(page).getByRole('button', { name: /^Close (Hello|Second)$/ })).toHaveCount(1)
    await arrow(page, name).click()
    await expect(sessionList(page, name)).toHaveCount(0)
    await expect(arrow(page, name)).toHaveAttribute('aria-expanded', 'false')
    await expect(frontRow(page)).toHaveText(`${name}2`)
    await expect(frontTab(page)).toHaveText('Second')
    await choose(page, name, 'Rename')
    await expect(nameField(page).locator('..')).toHaveCSS('background-color', 'rgb(244, 244, 245)')
    await expect(page.locator('.count')).toHaveText('2')
    await nameField(page).press('Escape')
    await startIn(anvil, page, claudes, join(folder, 'api'), 'Other')
    await expect(frontRow(page)).toHaveText('Other')
    await arrow(page, name).click()
    await expect(sessionNames(page)).toHaveText(['Hello', 'Second', 'Other'])
    await expect(frontTab(page)).toHaveText('Other')
  })

  test('shows the chat of a session, and the last session in front for the name of a workspace', async ({ anvil, page, claudes, folder }) => {
    await startNext(page, claudes, 'Second')
    await startNext(page, claudes, 'Third')
    await sessionNames(page).nth(1).click()
    await expect(frontTab(page)).toHaveText('Second')
    await expect(message(page)).toBeFocused()
    await startIn(anvil, page, claudes, join(folder, 'api'), 'Other')
    await names(page).first().click()
    await expect(titles(page)).toHaveText(['Hello', 'Second', 'Third'])
    await expect(frontTab(page)).toHaveText('Second')
    await expect(message(page)).toBeFocused()
    await sessionNames(page).last().click()
    await expect(titles(page)).toHaveText(['Other'])
    await expect(visible(page, '.prompt')).toHaveText(['Other'])
    await sessionNames(page).first().click()
    await expect(frontTab(page)).toHaveText('Hello')
    await names(page).first().click()
    await expect(message(page)).toBeFocused()
  })

  test('opens a new session at the end of any workspace that has no unsent one', async ({ anvil, page, claudes, folder }) => {
    const name = basename(folder)
    const create = (name: string) =>
      page.getByRole('button', { name: `New session in ${name}`, exact: true })
    await startIn(anvil, page, claudes, join(folder, 'api'), 'Other')
    await create(name).dblclick()
    await expect(sessionNames(page)).toHaveText(['Hello', 'New session', 'Other'])
    await expect(titles(page)).toHaveText(['Hello', 'New session'])
    await expect(frontRow(page)).toHaveText('New session')
    await expect(page.getByRole('button', { name: folder, exact: true })).toBeVisible()
    await expect(message(page)).toBeFocused()
    await expect(create(name)).toHaveCount(0)
    await expect(create('api')).toBeVisible()
    await sidebar(page).getByRole('button', { name: 'Close New session' }).click()
    await expect(frontTab(page)).toHaveText('Hello')
    await create(name).click()
    await expect(sessionNames(page)).toHaveText(['Hello', 'New session', 'Other'])
  })

  test('closes the session in front with the x of its row', async ({ page, claude, claudes }) => {
    await startNext(page, claudes, 'Second')
    await sessionNames(page).first().click()
    await sidebar(page).getByRole('button', { name: 'Close Hello' }).click()
    await expect(sessionNames(page)).toHaveText(['Second'])
    await expect(frontTab(page)).toHaveText('Second')
    await expect(message(page)).toBeFocused()
    await expect.poll(() => isRunning(claude.starts[0].pid)).toBe(false)
  })

  test('scrolls a long list and cuts a long name, with the full name in the tooltip', async ({ page, claudes, folder }) => {
    const long = 'Internationalization configuration documentation'
    await startNext(page, claudes, long)
    await choose(page, basename(folder), 'Rename')
    await nameField(page).fill(long)
    await nameField(page).press('Enter')
    for (const text of [names(page).first(), sessionNames(page).last()]) {
      await expect(text).toHaveText(long)
      await expect(text).toHaveCSS('text-overflow', 'ellipsis')
      expect(await text.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
      await expect(text.locator('..')).toHaveAttribute('title', long)
    }
    await page.setViewportSize({ width: 1000, height: 120 })
    await expect(sessionNames(page).last()).not.toBeInViewport()
    await sidebar(page).hover()
    await page.mouse.wheel(0, 500)
    await expect(sessionNames(page).last()).toBeInViewport()
  })
})

test('a new workspace scrolls into view in a long sidebar', async ({ anvil, page, claudes, folder }) => {
  await page.setViewportSize({ width: 1000, height: 300 })
  for (let number = 1; number <= 4; number++) {
    await startIn(anvil, page, claudes, join(folder, `w${number}`), `Session ${number}`)
  }
  await names(page).first().click()
  await expect(names(page).first()).toBeInViewport({ ratio: 1 })
  await sidebar(page).evaluate((element) => element.scrollTo(0, 0))
  await addWorkspace(page).click()
  await expect(frontRow(page)).toHaveText('New session')
  await expect(frontRow(page)).toBeInViewport({ ratio: 1 })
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

  test('keep work, unsent text, scroll position and opened outputs during a change of workspace', async ({ anvil, page, claude, claudes, folder }) => {
    claude.startAction('a', 'Bash', { command: 'npm test' })
    claude.completeAction('a', 'passed')
    claude.completeText('line\n\n'.repeat(60))
    await expect(visible(page, '.answer p')).toHaveCount(60)
    await page.locator('summary').click()
    await message(page).fill('Unsent')
    const chat = visible(page, '.chat')
    await chat.hover()
    await page.mouse.wheel(0, -200)
    await expect
      .poll(() => chat.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight))
      .toBeGreaterThan(100)
    const top = await chat.evaluate((element) => element.scrollTop)
    const other = await startIn(anvil, page, claudes, join(folder, 'api'), 'Other')
    claude.completeText('More')
    await expect(page.locator('.answer')).toHaveCount(2)
    await names(page).first().click()
    await expect(visible(page, '.answer')).toHaveCount(2)
    expect(await chat.evaluate((element) => element.scrollTop)).toBe(top)
    await expect(message(page)).toHaveValue('Unsent')
    await expect(page.locator('details .action-box')).toBeVisible()
    await expect(page.getByRole('status')).toHaveText('Working')
    expect([claude.promptsBeforeStop, other.promptsBeforeStop]).toEqual([[], []])
    expect([claude, other].every(({ starts }) => isRunning(starts[0].pid))).toBe(true)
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

  test('stays after the first prompt when the user saved it before', async ({ anvil, page, claude, folder }) => {
    await choose(page, 'New workspace', 'Rename')
    await nameField(page).fill('Mine')
    await nameField(page).press('Enter')
    await startConversation(anvil, page, claude, folder)
    await expect(sessionNames(page)).toHaveText(['Hello'])
    await expect(names(page)).toHaveText(['Mine'])
  })

  test('is still the name of the folder after a rename that changed no text', async ({ anvil, page, claude, folder }) => {
    await choose(page, 'New workspace', 'Rename')
    await nameField(page).press('Enter')
    await startConversation(anvil, page, claude, folder)
    await expect(names(page)).toHaveText([basename(folder)])
  })

  test('is / for the top folder of the disk', async ({ anvil, page, claude }) => {
    await startConversation(anvil, page, claude, '/')
    await expect(names(page)).toHaveText(['/'])
  })
})

test('the menu closes with Escape and with a click outside', async ({ page }) => {
  const options = page.getByRole('button', { name: 'Options for New workspace' })
  const rename = page.getByRole('button', { name: 'Rename' })
  for (const close of [() => page.keyboard.press('Escape'), () => page.getByRole('heading').click()]) {
    await options.click()
    await expect(rename).toBeVisible()
    const [button, menu] = [(await options.boundingBox())!, (await page.locator('.menu').boundingBox())!]
    expect(menu.y).toBeCloseTo(button.y + button.height, 0)
    expect(menu.x + menu.width).toBeCloseTo(button.x + button.width, 0)
    await close()
    await expect(rename).toBeHidden()
  }
})

test('the menu opens above a button at the bottom edge, so a double click closes no workspace', async ({ anvil, page, claudes, folder }) => {
  await page.setViewportSize({ width: 1000, height: 250 })
  for (const name of ['a', 'b']) await startIn(anvil, page, claudes, join(folder, name), name)
  await addWorkspace(page).click()
  await expect(names(page)).toHaveText(['a', 'b', 'New workspace'])
  await sidebar(page).evaluate((element) => element.scrollTo(0, 0))
  const options = page.getByRole('button', { name: 'Options for New workspace' })
  await options.click()
  const [button, menu] = [
    (await options.boundingBox())!,
    (await page.locator('.menu').filter({ visible: true }).boundingBox())!
  ]
  expect(menu.y + menu.height).toBeLessThanOrEqual(button.y + 1)
  await page.keyboard.press('Escape')
  await options.dblclick()
  await page.waitForTimeout(200)
  await expect(names(page)).toHaveText(['a', 'b', 'New workspace'])
})

test.describe('close', () => {
  test.beforeEach(({ anvil, page, claude, folder }) => startConversation(anvil, page, claude, folder))

  test('stops the Claude processes of all its sessions and no others', async ({ anvil, page, claude, claudes, folder }) => {
    const second = await startNext(page, claudes, 'Second')
    second.askToRun('a', 'Bash', { command: 'ls' })
    await expect(page.locator('.approval')).toHaveCount(1)
    const other = await startIn(anvil, page, claudes, join(folder, 'api'), 'Other')
    await choose(page, basename(folder), 'Close')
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
    await expect(titles(page)).toHaveText(['In c'])
    await expect(message(page)).toBeFocused()
    await page.keyboard.press('Meta+w')
    await expect(names(page)).toHaveText([basename(folder)])
    await expect(frontTab(page)).toHaveText('Hello')
    await expect(message(page)).toBeFocused()
  })

  for (const { below, hidden } of [
    { below: 'Third', hidden: [] },
    { below: 'e', hidden: ['c', 'd'] }
  ]) {
    test(`keeps the session in front for a double click above the row "${below}"`, async ({ anvil, page, claudes, folder }) => {
      await startIn(anvil, page, claudes, join(folder, 'b'), 'In b')
      await startIn(anvil, page, claudes, join(folder, 'c'), 'Second')
      await startNext(page, claudes, 'Third')
      await startIn(anvil, page, claudes, join(folder, 'd'), 'In d')
      await startIn(anvil, page, claudes, join(folder, 'e'), 'In e')
      for (const name of hidden) await arrow(page, name).click()
      await sessionNames(page).first().click()
      await expect(frontTab(page)).toHaveText('Hello')
      await page.getByRole('button', { name: 'Options for b', exact: true }).click()
      const { x, y, width, height } = (await page
        .getByRole('button', { name: 'Close', exact: true })
        .boundingBox())!
      const point = { x: x + width / 2, y: y + height / 2 }
      await page.mouse.click(point.x, point.y)
      await expect(names(page)).toHaveText([basename(folder), 'c', 'd', 'e'])
      const row = await page.evaluate(
        ({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.title,
        point
      )
      expect(row).toBe(below)
      await page.mouse.down({ clickCount: 2 })
      await page.mouse.up({ clickCount: 2 })
      await page.waitForTimeout(200)
      await expect(frontTab(page)).toHaveText('Hello')
    })
  }

  test('replaces the only workspace with a new one that has the folder of the session in front', async ({ page, claude, folder }) => {
    await message(page).fill('Unsent')
    await choose(page, basename(folder), 'Close')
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
  await names(page).first().click()
  await arrow(page, name).click()
  await expect(sessionNames(page)).toHaveText(['Other'])
  await page.reload()
  await expect(names(page)).toHaveText([name, 'Renamed'])
  await expect(sessionNames(page)).toHaveText(['Hello', 'Other'])
  expect(await colors(page)).toEqual([teal, indigo])
  await expect(titles(page)).toHaveText(['Hello'])
  claude.answer('After')
  await expect(visible(page, '.answer')).toHaveText(['After'])
  await names(page).last().click()
  await page.keyboard.press('Meta+t')
  await expect(page.getByRole('button', { name: join(folder, 'api') })).toBeVisible()
})
