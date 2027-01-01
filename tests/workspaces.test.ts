import type { Page } from '@playwright/test'
import { basename, join } from 'node:path'
import {
  chooseInFolderWindow,
  confirmClose,
  endTurns,
  expect,
  isRunning,
  quitForShutdown,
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
const ages = (page: Page) => page.locator('.age')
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
    expect(await colors(page)).toEqual([teal, violet, pink, lime, blue, teal])
    await choose(page, 'w3', 'Close')
    await confirmClose(page)
    await expect(names(page)).toHaveCount(5)
    await addWorkspace(page).click()
    await expect(names(page)).toHaveCount(6)
    expect(await colors(page)).toEqual([teal, violet, lime, blue, teal, pink])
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

  test('hides and shows again, keeps its open groups and leaves the focus in the prompt box', async ({ page, claudes, folder }) => {
    await startNext(page, claudes, 'Second')
    await arrow(page, basename(folder)).click()
    await page.getByRole('button', { name: 'Hide sidebar' }).click()
    await expect(sidebar(page)).toHaveCount(0)
    await expect(message(page)).toBeFocused()
    const windowWidth = await page.evaluate(() => innerWidth)
    await expect.poll(async () => (await page.locator('.workspace').boundingBox())!.width).toBe(windowWidth)
    await page.keyboard.press('Meta+1')
    await expect(frontTab(page)).toHaveText('Hello')
    await page.getByRole('button', { name: 'Show sidebar' }).click()
    await expect(sidebar(page)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Show sidebar' })).toHaveCount(0)
    await expect(arrow(page, basename(folder))).toHaveAttribute('aria-expanded', 'false')
    await expect(message(page)).toBeFocused()
  })

  test('shows which row and button the mouse is over', async ({ page, claudes }) => {
    await startNext(page, claudes, 'Second')
    const row = page.locator('.sidebar-sessions .sidebar-row').first()
    await expect(row).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await row.hover()
    await expect(row).toHaveCSS('background-color', 'rgb(238, 239, 240)')
    await frontRow(page).hover()
    await expect(row).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(frontRow(page).locator('..')).toHaveCSS('background-color', 'rgb(228, 229, 231)')
    await pencil(page, 'Second').hover()
    await expect(pencil(page, 'Second')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.07)')
  })

  test('gets the width that the user drags, inside its limits, and keeps it', async ({ page }) => {
    const width = async () => (await page.locator('.sidebar').boundingBox())!.width
    const edge = page.getByRole('separator', { name: 'Sidebar width' })
    const drag = async (x: number) => {
      const { x: left, width: size } = (await edge.boundingBox())!
      await page.mouse.move(left + size / 2, 300)
      await page.mouse.down()
      await page.mouse.move(x, 300, { steps: 5 })
      await page.mouse.up()
    }
    await message(page).focus()
    await drag(400)
    await expect.poll(width).toBe(400)
    await expect(message(page)).toBeFocused()
    await page.mouse.move(300, 300)
    expect(await width()).toBe(400)
    await drag(20)
    await expect.poll(width).toBe(240)
    await drag(900)
    await expect.poll(width).toBe(480)
    await edge.press('ArrowLeft')
    await expect.poll(width).toBe(464)
    await page.reload()
    await expect.poll(width).toBe(464)
    await page.getByRole('button', { name: 'Hide sidebar' }).click()
    await expect(edge).toHaveCount(0)
  })

  test('closes the session in front with the x of its row', async ({ page, claude, claudes }) => {
    await startNext(page, claudes, 'Second')
    await sessionNames(page).first().click()
    await sidebar(page).getByRole('button', { name: 'Close Hello' }).click()
    await confirmClose(page)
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
    await page.setViewportSize({ width: 1000, height: 200 })
    await expect(sessionNames(page).last()).not.toBeInViewport()
    await sidebar(page).hover()
    await page.mouse.wheel(0, 500)
    await expect(sessionNames(page).last()).toBeInViewport()
  })
})

test('shows the time since the last message or answer of each session, also after a restart', async ({ anvil, page, claude, claudes, folder, launch }) => {
  await expect(ages(page)).toHaveCount(0)
  await page.clock.install()
  await page.reload()
  await startConversation(anvil, page, claude, folder)
  await expect(ages(page)).toHaveText(['now'])
  await page.clock.runFor(5.5 * 60_000)
  await expect(ages(page)).toHaveText(['5m'])
  await page.clock.runFor(3 * 3_600_000)
  await expect(ages(page)).toHaveText(['3h'])
  await page.clock.setSystemTime(Date.now() + 50 * 3_600_000)
  await page.clock.runFor(30_000)
  await expect(ages(page)).toHaveText(['2d'])
  await page.reload()
  await expect(ages(page)).toHaveCount(1)
  await page.clock.setSystemTime(Date.now())
  await page.clock.runFor(30_000)
  await expect(ages(page)).toHaveText(['now'])
  await startNext(page, claudes, 'Second')
  await expect(ages(page)).toHaveCount(2)
  await quitForShutdown(anvil)
  await expect(ages(await (await launch()).firstWindow())).toHaveCount(2)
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
    await expect(page.getByRole('status')).toHaveText(/\d+s$/)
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

test.describe('name of a session', () => {
  test('changes with Enter or a click outside, and stays with Escape or no text', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    await pencil(page, 'Hello').click()
    await expect(sessionField(page)).toBeFocused()
    await expect(sessionField(page)).toHaveValue('Hello')
    await expect(pencil(page, 'Hello')).toHaveCount(0)
    await expect(sidebar(page).getByRole('button', { name: 'Close Hello' })).toHaveCount(0)
    await page.keyboard.type('  Login bug ')
    await page.keyboard.press('Enter')
    await expect(sessionNames(page)).toHaveText(['Login bug'])
    await expect(titles(page)).toHaveText(['Login bug'])
    await expect(message(page)).toBeFocused()

    await pencil(page, 'Login bug').click()
    await sessionField(page).fill('Billing')
    await page.locator('.messages').click()
    await expect(sessionNames(page)).toHaveText(['Billing'])
    await expect(titles(page)).toHaveText(['Billing'])

    for (const { text, key } of [{ text: 'Other', key: 'Escape' }, { text: '   ', key: 'Enter' }]) {
      await pencil(page, 'Billing').click()
      await sessionField(page).fill(text)
      await sessionField(page).press(key)
      await expect(sessionField(page)).toHaveCount(0)
      await expect(message(page)).toBeFocused()
      await page.waitForTimeout(200)
      await expect(sessionNames(page)).toHaveText(['Billing'])
    }

    claude.answer('Still here')
    await expect(visible(page, '.answer')).toHaveText(['Still here'])
    expect(claude.promptsBeforeStop).toEqual([])
    await sendPrompt(page, claude, 'Another prompt')
    await expect(titles(page)).toHaveText(['Billing'])
  })

  test('stays after the first prompt when the user saved it before', async ({ anvil, page, claude, folder }) => {
    await pencil(page, 'New session').click()
    await sessionField(page).fill('Mine')
    await sessionField(page).press('Enter')
    await expect(titles(page)).toHaveText(['Mine'])
    await startConversation(anvil, page, claude, folder)
    await expect(names(page)).toHaveText([basename(folder)])
    await expect(sessionNames(page)).toHaveText(['Mine'])
    await expect(titles(page)).toHaveText(['Mine'])
  })

  test('is still set by the first prompt after a rename that changed no text', async ({ anvil, page, claude, folder }) => {
    await pencil(page, 'New session').click()
    await sessionField(page).press('Enter')
    await startConversation(anvil, page, claude, folder)
    await expect(sessionNames(page)).toHaveText(['Hello'])
  })

  test('changes with a double click on any row, which comes to the front', async ({ anvil, page, claude, claudes, folder }) => {
    await startConversation(anvil, page, claude, folder)
    await startIn(anvil, page, claudes, join(folder, 'api'), 'Other')
    await sessionNames(page).first().dblclick()
    await expect(frontTab(page)).toHaveText('Hello')
    await page.waitForTimeout(200)
    await expect(sessionField(page)).toBeFocused()
    await page.keyboard.type('Other')
    await page.keyboard.press('Enter')
    await expect(sessionNames(page)).toHaveText(['Other', 'Other'])
    await expect(titles(page)).toHaveText(['Other'])
  })

  test('changes with a double click where the x appears, and closes no session', async ({ anvil, page, claude, claudes, folder }) => {
    await startConversation(anvil, page, claude, folder)
    await startNext(page, claudes, 'Second')
    const row = page.locator('.sidebar-sessions .sidebar-row').first()
    const { width, height } = (await row.boundingBox())!
    await row.dblclick({ position: { x: width - 14, y: height / 2 } })
    await expect(sessionField(page)).toHaveValue('Hello')
    await expect(titles(page)).toHaveText(['Hello', 'Second'])
  })

  test('keeps its field open for clicks and a selection with the mouse', async ({ page }) => {
    await pencil(page, 'New session').click()
    await sessionField(page).click()
    const { x, y, width, height } = (await sessionField(page).boundingBox())!
    await page.mouse.move(x + width / 2, y + height / 2)
    await page.mouse.down()
    await page.mouse.move(x - 10, y + height / 2)
    await page.mouse.up()
    await page.waitForTimeout(200)
    await expect(sessionField(page)).toBeFocused()
  })

  test('shows no field for the second click of a double click on the pencil', async ({ page }) => {
    await pencil(page, 'New session').dispatchEvent('click', { detail: 2 })
    await page.waitForTimeout(200)
    await expect(sessionField(page)).toHaveCount(0)
  })

  test('shows no field for a double click on the x', async ({ anvil, page, claude, claudes, folder }) => {
    await startConversation(anvil, page, claude, folder)
    await startNext(page, claudes, 'Second')
    await endTurns(page, claudes)
    await sessionNames(page).first().click()
    await sidebar(page).getByRole('button', { name: 'Close Hello' }).dblclick()
    await expect(sessionNames(page)).toHaveText(['Second'])
    await page.waitForTimeout(200)
    await expect(sessionField(page)).toHaveCount(0)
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

  test('can be one that the user picks, and stays after a reload', async ({ page }) => {
    const open = () => page.getByRole('button', { name: 'Options for New workspace' }).click()
    const icon = page.getByRole('button', { name: 'Pick a color' })
    const code = page.getByLabel('Color code')
    const shades = page.getByLabel('Saturation and brightness')
    const own = swatch(page, 'Your color')
    await open()
    await expect(own).toHaveCount(0)
    await icon.click()
    await expect(code).toHaveValue('#00e0b8')
    await code.fill('#FF8800')
    await expect.poll(() => colors(page)).toEqual(['rgb(255, 136, 0)'])
    await expect(own).toHaveAttribute('aria-pressed', 'true')
    await expect(icon).toBeVisible()

    const { x, y, width, height } = (await shades.boundingBox())!
    await page.mouse.move(x + 20, y + 20)
    await page.mouse.down()
    await page.mouse.move(x + width + 50, y - 50)
    await expect(code).toHaveValue('#ff8800')
    await page.mouse.move(x + width / 2, y + height / 2)
    await expect(code).toHaveValue('#806240')
    expect(await colors(page)).toEqual(['rgb(255, 136, 0)'])
    await page.mouse.up()
    await expect.poll(() => colors(page)).not.toEqual(['rgb(255, 136, 0)'])

    await code.fill('#ff0000')
    await page.getByLabel('Hue').fill('240')
    await page.getByLabel('Hue').press('Shift')
    await expect.poll(() => colors(page)).toEqual(['rgb(0, 0, 255)'])
    await shades.press('ArrowLeft')
    await expect.poll(() => colors(page)).toEqual(['rgb(5, 5, 255)'])
    await code.press('Backspace')
    await shades.press('Backspace')
    await expect(names(page)).toHaveText(['New workspace'])
    await expect(code).toHaveValue('#0505ff')

    await page.keyboard.press('Escape')
    await expect(code).toBeHidden()
    await expect(icon).toBeVisible()
    await page.reload()
    await expect.poll(() => colors(page)).toEqual(['rgb(5, 5, 255)'])
    await open()
    await swatch(page, 'Pink').click()
    await expect.poll(() => colors(page)).toEqual([pink])
    await expect(own).toHaveCount(0)
    await icon.click()
    await expect(code).toHaveValue('#ff2e93')
    await code.fill('#123456')
    await page.waitForTimeout(200)
    await expect(code).toHaveValue('#123456')
    await expect.poll(() => colors(page)).toEqual(['rgb(18, 52, 86)'])
  })

  test('counts for the color of the next workspace', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    await page.getByRole('button', { name: `Options for ${basename(folder)}`, exact: true }).click()
    await swatch(page, 'Violet').click()
    await expect.poll(() => colors(page)).toEqual([violet])
    await page.keyboard.press('Escape')
    await addWorkspace(page).click()
    await expect(names(page)).toHaveCount(2)
    expect(await colors(page)).toEqual([violet, teal])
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

test('the keys of the menu operate only while it is open', async ({ anvil, page, claudes, folder }) => {
  for (const name of ['a', 'b']) await startIn(anvil, page, claudes, join(folder, name), name)
  const open = (name: string) => page.getByRole('button', { name: `Options for ${name}`, exact: true }).click()
  await open('b')
  await page.keyboard.press('d')
  await expect(page.locator('.menu:popover-open')).toHaveCount(1)
  await page.keyboard.press('u')
  await expect(names(page)).toHaveText(['b', 'a'])
  await expect(page.locator('.menu:popover-open')).toHaveCount(0)
  await page.keyboard.type('nrud')
  await expect(message(page).filter({ visible: true })).toHaveValue('nrud')
  await expect(names(page)).toHaveText(['b', 'a'])
  await open('a')
  await page.keyboard.press('r')
  await nameField(page).fill('Renamed')
  await nameField(page).press('Enter')
  await expect(names(page)).toHaveText(['b', 'Renamed'])
  await open('Renamed')
  await page.keyboard.press('n')
  await expect(sessionNames(page)).toHaveText(['b', 'a', 'New session'])
  await open('b')
  await page.keyboard.press('Backspace')
  await confirmClose(page)
  await expect(names(page)).toHaveText(['Renamed'])
})

test('the menu closes with Escape and with a click outside', async ({ page }) => {
  const options = page.getByRole('button', { name: 'Options for New workspace' })
  const rename = page.getByRole('button', { name: 'Rename', exact: true })
  for (const close of [() => page.keyboard.press('Escape'), () => page.getByRole('heading').click()]) {
    await options.click()
    await expect(rename).toBeVisible()
    const [button, menu] = [(await options.boundingBox())!, (await page.locator('.sidebar-row .menu').boundingBox())!]
    expect(menu.y).toBeCloseTo(button.y + button.height, 0)
    expect(menu.x + menu.width).toBeCloseTo(button.x + button.width, 0)
    await close()
    await expect(rename).toBeHidden()
  }
})

test('the menu opens above a button at the bottom edge, so a double click closes no workspace', async ({ anvil, page, claudes, folder }) => {
  await page.setViewportSize({ width: 1000, height: 560 })
  for (const name of ['a', 'b']) await startIn(anvil, page, claudes, join(folder, name), name)
  await addWorkspace(page).click()
  await expect(names(page)).toHaveText(['a', 'b', 'New workspace'])
  await arrow(page, 'New workspace').click()
  await sidebar(page).evaluate((element) => element.scrollTo(0, 0))
  const options = page.getByRole('button', { name: 'Options for New workspace' })
  await options.click()
  const [button, menu] = [
    (await options.boundingBox())!,
    (await page.locator('.menu').filter({ visible: true }).boundingBox())!
  ]
  expect(menu.y + menu.height).toBeLessThanOrEqual(button.y + 1)
  await page.keyboard.press('Escape')
  for (const height of [560, 350, 300]) {
    await page.setViewportSize({ width: 1000, height })
    await options.dblclick()
    await page.waitForTimeout(200)
    await expect(names(page)).toHaveText(['a', 'b', 'New workspace'])
    await expect(nameField(page)).toHaveCount(0)
    if (await visible(page, '.menu').count()) await page.keyboard.press('Escape')
  }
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

  for (const { below, hidden } of [
    { below: 'e', hidden: [] },
    { below: 'In f', hidden: ['c'] }
  ]) {
    test(`keeps the session in front for a double click above the row "${below}"`, async ({ anvil, page, claudes, folder }) => {
      await startIn(anvil, page, claudes, join(folder, 'b'), 'In b')
      await startIn(anvil, page, claudes, join(folder, 'c'), 'Second')
      await startNext(page, claudes, 'Third')
      await startNext(page, claudes, 'Fourth')
      await startIn(anvil, page, claudes, join(folder, 'd'), 'In d')
      await startIn(anvil, page, claudes, join(folder, 'e'), 'In e')
      await startIn(anvil, page, claudes, join(folder, 'f'), 'In f')
      await endTurns(page, claudes)
      for (const name of hidden) await arrow(page, name).click()
      await sessionNames(page).first().click()
      await expect(frontTab(page)).toHaveText('Hello')
      await sidebar(page).evaluate((element) => element.scrollTo(0, 0))
      await page.getByRole('button', { name: 'Options for b', exact: true }).click()
      const { x, y, width, height } = (await page
        .getByRole('button', { name: 'Close', exact: true })
        .boundingBox())!
      const point = { x: x + width / 2, y: y + height / 2 }
      await page.mouse.click(point.x, point.y)
      await expect(names(page)).toHaveText([basename(folder), 'c', 'd', 'e', 'f'])
      const row = await page.evaluate(
        ({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.title,
        point
      )
      expect(row).toBe(below)
      await page.mouse.down({ clickCount: 2 })
      await page.mouse.up({ clickCount: 2 })
      await page.waitForTimeout(200)
      await expect(frontTab(page)).toHaveText('Hello')
      await expect(sessionField(page)).toHaveCount(0)
    })
  }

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
