import type { ElectronApplication, Page } from '@playwright/test'
import {
  clickMenuItem,
  expect,
  FakeClaude,
  quitForShutdown,
  startConversation,
  startNext,
  test as base
} from './anvil'

const glass = ['/System/Library/Sounds/Glass.aiff']
const SOUND_GAP_MS = 1100

const test = base.extend<{ second: FakeClaude }>({
  second: async ({ anvil, page, claude, claudes, folder }, use) => {
    await startConversation(anvil, page, claude, folder)
    await use(await startNext(page, claudes, 'Second'))
  }
})

const soundSwitch = (page: Page) =>
  page.getByRole('switch', { name: 'Sound when a session needs you or is ready' })
const showSection = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name }).click()
const tab = (page: Page, title: string) => page.locator('.tab-name').filter({ hasText: title })
const allow = (page: Page) => page.getByRole('button', { name: 'Allow' }).filter({ visible: true })

function alertsOf(anvil: ElectronApplication) {
  return anvil.evaluate(
    () => (globalThis as unknown as { alerts: { sounds: string[][]; badges: number[] } }).alerts
  )
}

async function expectState(page: Page, title: string, state: string) {
  await expect(tab(page, title).getByRole('img', { name: state })).toBeVisible()
}

async function open(page: Page, title: string) {
  await tab(page, title).click()
  await expect(page.locator('.tab-name[aria-current="true"]')).toHaveText(title)
}

async function expectSounds(anvil: ElectronApplication, count: number) {
  expect((await alertsOf(anvil)).sounds).toEqual(Array(count).fill(glass))
}

async function expectBadge(anvil: ElectronApplication, count: number) {
  await expect.poll(async () => (await alertsOf(anvil)).badges.at(-1)).toBe(count)
}

async function expectInboxCount(page: Page, count: number) {
  await expect(page.locator('.inbox-row')).toHaveCount(count)
}

function askToRun(claude: FakeClaude, id: string) {
  claude.askToRun(id, 'Bash', { command: id })
}

for (const [way, state, act] of [
  ['needs an answer', 'Needs your answer', (claude) => askToRun(claude, 'one')],
  ['is ready', 'Ready', (claude) => claude.answer('Hi')],
  ['ends with an error', 'Ready', (claude) => claude.fail('API Error: overloaded')],
  ['is stopped', 'Ready', (claude) => claude.endStopped()],
  ['loses its Claude Code', 'Ready', (claude) => claude.exit(1)]
] as [string, string, (claude: FakeClaude) => void][]) {
  test(`a session that is not open and ${way} makes one sound`, async ({ anvil, page, claude, second: _second }) => {
    await expectSounds(anvil, 0)
    act(claude)
    await expectState(page, 'Hello', state)
    await expectSounds(anvil, 1)
  })
}

test('the app icon shows the number of the Inbox, also after a reload and a restart', async ({
  anvil, page, claude, launch, second
}) => {
  await expectBadge(anvil, 0)
  claude.answer('Hi')
  await expectInboxCount(page, 1)
  await expectBadge(anvil, 1)
  askToRun(second, 'one')
  await expectInboxCount(page, 2)
  await expectBadge(anvil, 2)
  const { sounds } = await alertsOf(anvil)
  await page.reload()
  await expectInboxCount(page, 2)
  await expectSounds(anvil, sounds.length)
  await open(page, 'Hello')
  await expectInboxCount(page, 1)
  await expectBadge(anvil, 1)
  await open(page, 'Second')
  await allow(page).click()
  await expectInboxCount(page, 0)
  await expectBadge(anvil, 0)
  await open(page, 'Hello')
  await quitForShutdown(anvil)

  const next = await launch()
  await expectInboxCount(await next.firstWindow(), 1)
  expect((await alertsOf(next)).badges[0]).toBe(1)
  await expectSounds(next, 0)
})

async function answerWithWorkInBackground(page: Page, claude: FakeClaude, title: string, ...work: string[]) {
  claude.runInBackground(...work)
  claude.answer('I wait for the work.')
  await expect
    .poll(() => page.evaluate(async (title) => {
      const { sessions } = await window.anvil.getState()
      return sessions.find((session) => session.title === title)!.workingSince
    }, title))
    .toBeNull()
}

test('a session is ready only when all of its work in the background ends', async ({ anvil, page, claude, second: _second }) => {
  await answerWithWorkInBackground(page, claude, 'Hello', 'Review', 'Tests')
  claude.runInBackground('Tests')
  await page.waitForTimeout(SOUND_GAP_MS)
  await expectState(page, 'Hello', 'Working')
  await expectInboxCount(page, 0)
  await expectBadge(anvil, 0)
  await expectSounds(anvil, 0)
  claude.runInBackground()
  await expectState(page, 'Hello', 'Ready')
  await expectInboxCount(page, 1)
  await expectBadge(anvil, 1)
  await expectSounds(anvil, 1)
})

test('the switch turns the sound off and on, but not the number', async ({ anvil, page, claude, second: _second }) => {
  await clickMenuItem(anvil)
  await showSection(page, 'Alerts')
  await expect(soundSwitch(page)).toBeChecked()
  await soundSwitch(page).focus()
  await page.keyboard.press('Space')
  await expect(soundSwitch(page)).not.toBeChecked()
  claude.answer('Hi')
  await expectInboxCount(page, 1)
  await expectBadge(anvil, 1)
  await page.keyboard.press('Space')
  await expect(soundSwitch(page)).toBeChecked()
  await expectSounds(anvil, 0)
  claude.begin()
  claude.answer('Again')
  await expect.poll(async () => (await alertsOf(anvil)).sounds.length).toBe(1)
})
