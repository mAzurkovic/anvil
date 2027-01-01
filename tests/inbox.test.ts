import type { Page } from '@playwright/test'
import { basename, join } from 'node:path'
import {
  confirmClose,
  expect,
  FakeClaude,
  quitForShutdown,
  startConversation,
  startIn,
  startNext,
  test
} from './anvil'

const inbox = (page: Page) => page.getByRole('list', { name: 'Inbox' })
const entries = (page: Page) => inbox(page).getByRole('button')
const entry = (page: Page, title: string) => entries(page).filter({ hasText: title })
const count = (page: Page) => page.locator('.inbox-count')
const empty = (page: Page) => page.getByText('Nothing is waiting for you')
const workspaces = (page: Page) => page.getByRole('navigation', { name: 'Workspaces' })
const arrows = (page: Page) => workspaces(page).getByRole('button', { name: /^Sessions in/ })
const front = (page: Page) => page.locator('.tab-name[aria-current="true"] .tab-title')
const titles = (page: Page) => page.locator('.tab-title')
const message = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const allow = (page: Page) => page.getByRole('button', { name: 'Allow' }).filter({ visible: true })

async function expectInbox(page: Page, expected: string[]) {
  await expect
    .poll(() =>
      entries(page).evaluateAll((rows) =>
        rows.map((row) =>
          [row.querySelector('.state')!.getAttribute('aria-label'), ...[...row.children].slice(1).filter((part) => part.className !== 'inbox-need').map((part) => part.textContent)].join(' | ')
        )
      )
    )
    .toEqual(expected)
  if (expected.length) await expect(count(page)).toHaveText(String(expected.length))
  else await expect(count(page)).toHaveCount(0)
  await expect(empty(page)).toBeVisible({ visible: !expected.length })
}

function askToRun(claude: FakeClaude) {
  claude.askToRun('ask', 'Bash', { command: 'ls' })
}

test('says that nothing waits when it is empty, below the workspaces', async ({ page }) => {
  await expectInbox(page, [])
  const [title, list] = [(await empty(page).boundingBox())!, (await workspaces(page).boundingBox())!]
  expect(title.y).toBeGreaterThan(list.y + list.height)
})

test.describe('sessions in two workspaces', () => {
  let home: string
  let second: FakeClaude
  let third: FakeClaude
  let fourth: FakeClaude

  test.beforeEach(async ({ anvil, page, claude, claudes, folder }) => {
    home = basename(folder)
    await startConversation(anvil, page, claude, folder)
    second = await startNext(page, claudes, 'Second')
    third = await startIn(anvil, page, claudes, join(folder, 'api'), 'Third')
    fourth = await startNext(page, claudes, 'Fourth')
  })

  test('are listed when they wait, those that need an answer first, in the order of the sidebar', async ({ page, claude }) => {
    await expectInbox(page, [])
    third.answer('Hi')
    await expectInbox(page, ['Ready | Third | api'])
    askToRun(fourth)
    await expectInbox(page, ['Needs your answer | Fourth | api', 'Ready | Third | api'])
    claude.answer('Hi')
    askToRun(second)
    const all = [
      `Needs your answer | Second | ${home}`,
      'Needs your answer | Fourth | api',
      `Ready | Hello | ${home}`,
      'Ready | Third | api'
    ]
    await expectInbox(page, all)
    await arrows(page).first().click()
    await expectInbox(page, all)
    await page.reload()
    await expectInbox(page, all)
  })

  test('open with one click, also from a collapsed workspace', async ({ page, claude }) => {
    claude.answer('Hi')
    await arrows(page).first().click()
    await entry(page, 'Hello').click()
    await expect(titles(page)).toHaveText(['Hello', 'Second'])
    await expect(front(page)).toHaveText('Hello')
    await expect(message(page)).toBeFocused()
    await expect(arrows(page).first()).toHaveAttribute('aria-expanded', 'false')
    await expectInbox(page, [])
  })

  test('go out when a ready one opens with its tab, and never list a ready one in front', async ({ page }) => {
    third.answer('Hi')
    await expectInbox(page, ['Ready | Third | api'])
    await titles(page).first().click()
    await expectInbox(page, [])
    third.begin()
    third.answer('Again')
    await expect(page.getByText('Again')).toBeVisible()
    await expectInbox(page, [])
  })

  test('stay while they need an answer, also in front', async ({ page }) => {
    third.askToRun('one', 'Bash', { command: 'one' })
    third.askToRun('two', 'Bash', { command: 'two' })
    await entry(page, 'Third').click()
    await expect(allow(page)).toHaveCount(2)
    await allow(page).first().click()
    await expect(allow(page)).toHaveCount(1)
    await expectInbox(page, ['Needs your answer | Third | api'])
    await allow(page).click()
    await expectInbox(page, [])
  })

  test('do not open the next one with a double click', async ({ page, claude }) => {
    claude.answer('Hi')
    second.answer('Hi')
    third.answer('Hi')
    await expect(entries(page)).toHaveCount(3)
    const { x, y, width, height } = (await entry(page, 'Second').boundingBox())!
    const point = { x: x + width / 2, y: y + height / 2 }
    await page.mouse.click(point.x, point.y)
    await expect(front(page)).toHaveText('Second')
    await expect(entries(page)).toHaveCount(2)
    const under = await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.title,
      point
    )
    expect(under).toBe('Hello')
    await page.mouse.down({ clickCount: 2 })
    await page.mouse.up({ clickCount: 2 })
    await page.waitForTimeout(200)
    await expect(front(page)).toHaveText('Second')
    await expect(entries(page)).toHaveCount(2)
    await expect(message(page)).toBeFocused()
  })

  test('do not open with the second click of a double click on "Close" in a menu', async ({ page }) => {
    fourth.end()
    third.end()
    await expectInbox(page, ['Ready | Third | api'])
    await workspaces(page).getByText('Third').click()
    await workspaces(page).getByText('Hello').click()
    await expect(front(page)).toHaveText('Hello')
    second.answer('Hi')
    await expectInbox(page, [`Ready | Second | ${home}`])
    await page.getByRole('button', { name: 'Options for api' }).click()
    const close = page.locator('.menu:popover-open').getByRole('button', { name: 'Close' })
    const { y: top } = (await close.boundingBox())!
    await page.setViewportSize({ width: 1000, height: Math.round(top) + 85 })
    const { x, y, width, height } = (await close.boundingBox())!
    const point = { x: x + width / 2, y: y + height / 2 }
    await page.mouse.click(point.x, point.y)
    await expect(arrows(page)).toHaveCount(1)
    const under = await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.closest('.inbox-row')?.getAttribute('title'),
      point
    )
    expect(under).toBe('Second')
    await page.mouse.down({ clickCount: 2 })
    await page.mouse.up({ clickCount: 2 })
    await page.waitForTimeout(200)
    await expect(front(page)).toHaveText('Hello')
    await expect(entries(page)).toHaveCount(1)
    await expect(message(page)).toBeFocused()
  })

  test('do nothing in the workspaces with the second click of a double click', async ({ page }) => {
    third.answer('Hi')
    await expect(entries(page)).toHaveCount(1)
    const row = (await entry(page, 'Third').boundingBox())!
    await page.mouse.click(row.x + 5, row.y + 5)
    await expect(entries(page)).toHaveCount(0)
    for (const target of [
      arrows(page).first(),
      page.getByRole('button', { name: 'Options for api' }),
      workspaces(page).getByRole('button', { name: 'Third', exact: true })
    ]) {
      const box = (await target.boundingBox())!
      await page.mouse.move(box.x + 5, box.y + 5)
      await page.mouse.down({ clickCount: 2 })
      await page.mouse.up({ clickCount: 2 })
    }
    await page.waitForTimeout(200)
    await expect(arrows(page).first()).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator('.menu:popover-open')).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: 'Session name' })).toHaveCount(0)
    await expect(message(page)).toBeFocused()
  })

  test('follow a new name, and go out when they or their workspace close', async ({ page, claude }) => {
    askToRun(claude)
    askToRun(second)
    askToRun(fourth)
    await expect(entries(page)).toHaveCount(3)
    await page.getByRole('button', { name: 'Rename Fourth' }).click()
    await page.keyboard.type('Login bug')
    await page.keyboard.press('Enter')
    await expect(entries(page).last()).toContainText('Login bug')
    await page.getByRole('button', { name: 'Options for api' }).click()
    await page.locator('.menu:popover-open').getByRole('button', { name: 'Rename' }).click()
    await page.keyboard.type('Billing')
    await page.keyboard.press('Enter')
    await expectInbox(page, [
      `Needs your answer | Hello | ${home}`,
      `Needs your answer | Second | ${home}`,
      'Needs your answer | Login bug | Billing'
    ])
    await workspaces(page).getByRole('button', { name: 'Close Login bug' }).click()
    await confirmClose(page)
    await expect(entries(page)).toHaveCount(2)
    await page.getByRole('button', { name: `Options for ${home}` }).click()
    await page.locator('.menu:popover-open').getByRole('button', { name: 'Close' }).click()
    await confirmClose(page)
    await expectInbox(page, [])
  })

  test('are ready after a restart when they waited or worked before', async ({ anvil, page, claude, launch }) => {
    claude.answer('Hi')
    askToRun(third)
    await expect(entries(page)).toHaveCount(2)
    await quitForShutdown(anvil)
    await expectInbox(await (await launch()).firstWindow(), [
      `Ready | Hello | ${home}`,
      `Ready | Second | ${home}`,
      'Ready | Third | api'
    ])
  })

  test('scroll in at most half of the sidebar, move no workspace and hide with the sidebar', async ({ page, claude }) => {
    await page.setViewportSize({ width: 1000, height: 260 })
    await workspaces(page).evaluate((element) => element.scrollTo(0, 20))
    const top = (await arrows(page).first().boundingBox())!.y
    for (const each of [claude, second, third, fourth]) askToRun(each)
    await expect(entries(page)).toHaveCount(4)
    expect((await arrows(page).first().boundingBox())!.y).toBe(top)
    expect((await page.locator('.inbox').boundingBox())!.height).toBe(130)
    await expect(entries(page).last()).not.toBeInViewport()
    await inbox(page).hover()
    await page.mouse.wheel(0, 500)
    await expect(entries(page).last()).toBeInViewport({ ratio: 1 })
    await expect(count(page)).toBeInViewport({ ratio: 1 })
    await page.setViewportSize({ width: 1000, height: 300 })
    await workspaces(page).hover()
    await page.mouse.wheel(0, 1000)
    await expect(workspaces(page).getByRole('button', { name: 'Needs your answer Fourth' })).toBeInViewport({ ratio: 1 })
    await workspaces(page).evaluate((element) => element.scrollTo(0, 0))
    await page.getByRole('button', { name: 'Hide sidebar' }).click()
    await expect(page.locator('.inbox')).toBeHidden()
    await page.getByRole('button', { name: 'Show sidebar' }).click()
    await expect(entries(page)).toHaveCount(4)
  })

  test('say in one line what each session needs', async ({ page, claude }) => {
    const needs = page.locator('.inbox-need')
    claude.answer('## Fixed the **login** bug\n\nAll tests pass.')
    await expect(needs).toHaveText(['Fixed the login bug'])
    third.answer('I found two ways.\n\n- One\n- Two\n\nBoth work. Which one do you want?')
    await expect(needs).toHaveText(['Fixed the login bug', 'Which one do you want?'])
    second.askToRun('edit', 'Write', { file_path: 'notes.md', content: 'Hi' })
    askToRun(fourth)
    fourth.askToRun('more', 'Bash', { command: 'pwd' })
    const all = ['Edit notes.md?', 'Run ls (+1 more)', 'Fixed the login bug', 'Which one do you want?']
    await expect(needs).toHaveText(all)
    await page.reload()
    await expect(needs).toHaveText(all)
    await entry(page, 'Fourth').click()
    await allow(page).first().click()
    await expect(needs.nth(1)).toHaveText('Run pwd')
  })

  test('show the first question of a card, and cut a long line with all of it in the tooltip', async ({ page }) => {
    const question = 'Which of these libraries do you want to use for the dates in the calendar?'
    const options = [{ label: 'One', description: '' }, { label: 'Two', description: '' }]
    fourth.askToRun('q', 'AskUserQuestion', {
      questions: [{ question, header: 'Library', multiSelect: false, options }]
    })
    const need = page.locator('.inbox-need')
    await expect(need).toHaveText(question)
    await expect(need).toHaveAttribute('title', question)
    expect(await need.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
  })

  test('have a blue number, and cut a long name with the full name in the tooltip', async ({ page }) => {
    const long = 'Internationalization configuration documentation'
    await page.getByRole('button', { name: 'Rename Fourth' }).click()
    await page.keyboard.type(long)
    await page.keyboard.press('Enter')
    askToRun(fourth)
    await expect(count(page)).toHaveCSS('color', 'rgb(37, 99, 235)')
    const text = entries(page).locator('.sidebar-text')
    await expect(text).toHaveText(long)
    await expect(text).toHaveCSS('text-overflow', 'ellipsis')
    expect(await text.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
    await expect(entries(page)).toHaveAttribute('title', long)
  })
})
