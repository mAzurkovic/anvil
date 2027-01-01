import type { Page } from '@playwright/test'
import { basename, join } from 'node:path'
import {
  expect,
  FakeClaude,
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
})
