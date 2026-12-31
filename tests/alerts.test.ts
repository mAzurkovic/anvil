import type { ElectronApplication, Page } from '@playwright/test'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import {
  clickMenuItem,
  defaultModel,
  expect,
  FakeClaude,
  quitForShutdown,
  selectDefaultModel,
  selectFolder,
  selectModel,
  sendPrompt,
  startConversation,
  startNext,
  test as base
} from './anvil'
import type { FakeCodex } from './codex'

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
  test(`a session that is not open and ${way} makes one sound`, async ({ anvil, page, claude, second }) => {
    await expectSounds(anvil, 0)
    act(claude)
    await expectState(page, 'Hello', state)
    await expectSounds(anvil, 1)
  })
}

test('the open session makes no sound, also after the user opens a different one', async ({ anvil, page, second }) => {
  second.answer('Hi')
  await expect(page.getByText('Hi', { exact: true })).toBeVisible()
  await expect(tab(page, 'Second').locator('.state')).toHaveCount(0)
  second.begin()
  askToRun(second, 'one')
  await expectState(page, 'Second', 'Needs your answer')
  await expectBadge(anvil, 1)
  await open(page, 'Hello')
  await expectSounds(anvil, 0)
})

test('more approvals make a sound only after all the open ones are answered', async ({ anvil, page, claude, second }) => {
  askToRun(claude, 'one')
  await expectState(page, 'Hello', 'Needs your answer')
  await page.waitForTimeout(SOUND_GAP_MS)
  askToRun(claude, 'two')
  await open(page, 'Hello')
  await expect(allow(page)).toHaveCount(2)
  await expectSounds(anvil, 1)
  await allow(page).first().click()
  await expect(allow(page)).toHaveCount(1)
  await allow(page).click()
  await expectState(page, 'Hello', 'Working')
  await open(page, 'Second')
  await expectSounds(anvil, 1)
  askToRun(claude, 'three')
  await expectState(page, 'Hello', 'Needs your answer')
  await expectSounds(anvil, 2)
})

test('a session that waits less than 1 second after a sound adds only to the number', async ({ anvil, page, claude, claudes, second }) => {
  await startNext(page, claudes, 'Third')
  await anvil.evaluate(() => {
    performance.now = () => 1_000_000
  })
  claude.answer('Hi')
  await expectBadge(anvil, 1)
  await anvil.evaluate(() => {
    performance.now = () => 1_000_999
  })
  second.answer('Hi')
  await expectBadge(anvil, 2)
  await page.waitForTimeout(SOUND_GAP_MS)
  await expectSounds(anvil, 1)
  await anvil.evaluate(() => {
    performance.now = () => 1_001_000
  })
  claude.begin()
  claude.answer('Again')
  await expect.poll(async () => (await alertsOf(anvil)).sounds.length).toBe(2)
})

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

test('a session is ready only when all of its work in the background ends', async ({ anvil, page, claude, second }) => {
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

test('a session that the user opened during its work in the background becomes ready later', async ({ anvil, page, claude, second }) => {
  await answerWithWorkInBackground(page, claude, 'Hello', 'Tests')
  await open(page, 'Hello')
  await open(page, 'Second')
  await expectState(page, 'Hello', 'Working')
  claude.runInBackground()
  await expectState(page, 'Hello', 'Ready')
  await expectInboxCount(page, 1)
  await expectBadge(anvil, 1)
  await expectSounds(anvil, 1)
})

test('the open session makes no alert when its work in the background ends', async ({ anvil, page, second }) => {
  await answerWithWorkInBackground(page, second, 'Second', 'Tests')
  await expectState(page, 'Second', 'Working')
  second.runInBackground()
  await expect(tab(page, 'Second').locator('.state')).toHaveCount(0)
  await expectInboxCount(page, 0)
  await expectBadge(anvil, 0)
  await expectSounds(anvil, 0)
})

test('a session is not ready between its work in the background and a new turn', async ({ anvil, page, claude, second }) => {
  await answerWithWorkInBackground(page, claude, 'Hello', 'Tests')
  claude.runInBackground()
  claude.begin()
  await page.waitForTimeout(SOUND_GAP_MS)
  await expectState(page, 'Hello', 'Working')
  await expectInboxCount(page, 0)
  await expectSounds(anvil, 0)
  claude.answer('The tests pass.')
  await expectState(page, 'Hello', 'Ready')
  await expectSounds(anvil, 1)
})

test('a request from work in the background makes a sound immediately', async ({ anvil, page, claude, second }) => {
  await answerWithWorkInBackground(page, claude, 'Hello', 'Tests')
  claude.requestApproval('one', 'Bash', { command: 'ls' })
  await expectState(page, 'Hello', 'Needs your answer')
  await expectInboxCount(page, 1)
  await expectBadge(anvil, 1)
  await expectSounds(anvil, 1)
  await open(page, 'Hello')
  await allow(page).click()
  await open(page, 'Second')
  await expectState(page, 'Hello', 'Working')
  await expectInboxCount(page, 0)
  await expectBadge(anvil, 0)
  await page.waitForTimeout(SOUND_GAP_MS)
  claude.runInBackground()
  await expectState(page, 'Hello', 'Ready')
  await expectSounds(anvil, 2)
})

test('a session is ready when its Claude Code ends during work in the background', async ({ anvil, page, claude, second }) => {
  await answerWithWorkInBackground(page, claude, 'Hello', 'Tests')
  await open(page, 'Hello')
  await open(page, 'Second')
  claude.exit(0)
  await expectState(page, 'Hello', 'Ready')
  await expectInboxCount(page, 1)
  await expectSounds(anvil, 1)
})

test('a quit during work in the background puts the session in the Inbox, but not the open one', async ({
  anvil, page, claude, launch, second
}) => {
  await answerWithWorkInBackground(page, claude, 'Hello', 'Tests')
  await open(page, 'Hello')
  await open(page, 'Second')
  await answerWithWorkInBackground(page, second, 'Second', 'Review')
  await quitForShutdown(anvil)

  const next = await launch()
  const after = await next.firstWindow()
  await expectState(after, 'Hello', 'Ready')
  await expectInboxCount(after, 1)
  await expectBadge(next, 1)
  await expectSounds(next, 0)
})

test('the switch turns the sound off and on, but not the number', async ({ anvil, page, claude, second }) => {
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

test('the switch has the look of the design', async ({ anvil, page }) => {
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  await clickMenuItem(anvil)
  await showSection(page, 'Alerts')
  await expect(page.locator('.settings legend')).toHaveText('Alerts')
  await expect(soundSwitch(page)).toHaveCSS('background-color', 'rgb(37, 99, 235)')
  const { width, height } = (await soundSwitch(page).boundingBox())!
  expect([width, height]).toEqual([42, 24])
  await soundSwitch(page).click()
  await expect(soundSwitch(page)).toHaveCSS('background-color', 'rgb(127, 138, 148)')
})

test('the sound stays off after a restart, and is on after an update', async ({ launch, dataFolder }) => {
  let anvil = await launch()
  let page = await anvil.firstWindow()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  await clickMenuItem(anvil)
  await showSection(page, 'Alerts')
  await soundSwitch(page).click()
  await expect(soundSwitch(page)).not.toBeChecked()
  await anvil.close()

  anvil = await launch()
  page = await anvil.firstWindow()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  await clickMenuItem(anvil)
  await showSection(page, 'Alerts')
  await expect(soundSwitch(page)).not.toBeChecked()
  await anvil.close()

  const database = new DatabaseSync(join(dataFolder, 'anvil-dev.db'))
  database.exec("DELETE FROM setting WHERE key = 'sound'")
  database.close()
  anvil = await launch()
  page = await anvil.firstWindow()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  await clickMenuItem(anvil)
  await showSection(page, 'Alerts')
  await expect(soundSwitch(page)).toBeChecked()
})

test('a sound setting that Anvil cannot save shows the notice and applies until Anvil quits', async ({
  anvil, page, claude, claudes, dataFolder, folder
}) => {
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  const other = new DatabaseSync(join(dataFolder, 'anvil-dev.db'))
  try {
    other.exec("CREATE TRIGGER fail BEFORE INSERT ON setting BEGIN SELECT RAISE(ABORT, 'Disk full'); END")
    await clickMenuItem(anvil)
    await showSection(page, 'Alerts')
    await soundSwitch(page).click()
    await expect(page.locator('.save-error')).toContainText('Anvil cannot save your chats: Disk full')
    await expect(soundSwitch(page)).not.toBeChecked()
    await page.keyboard.press('Escape')
    await startConversation(anvil, page, claude, folder)
    await startNext(page, claudes, 'Second')
    claude.answer('Hi')
    await expectInboxCount(page, 1)
    await expectSounds(anvil, 0)
  } finally {
    other.close()
  }
})

test.describe('with ChatGPT', () => {
  test.use({ codexInstalled: true })

  async function startBehindClaude(
    anvil: ElectronApplication, page: Page, claudes: FakeClaude[], codex: FakeCodex, folder: string
  ) {
    await selectFolder(anvil, page, folder)
    await selectModel(page, 'GPT-6.1 Sol', 'ChatGPT')
    await sendPrompt(page, codex, 'Hello')
    await startNext(page, claudes, 'Second')
    await expectState(page, 'Hello', 'Working')
    await expectSounds(anvil, 0)
  }

  const askToRunInCodex = (codex: FakeCodex, itemId: string, threadId = 'thread-1') =>
    codex.request('item/commandExecution/requestApproval', { itemId, command: 'npm test', threadId })

  for (const [way, state, act] of [
    ['needs an answer', 'Needs your answer', (codex) => askToRunInCodex(codex, 'one')],
    ['is ready', 'Ready', (codex) => codex.answer('Hi')],
    ['ends with an error', 'Ready', (codex) => codex.end({ message: 'Too many requests' })],
    ['loses its Codex', 'Ready', (codex) => codex.exit(1)]
  ] as [string, string, (codex: FakeCodex) => void][]) {
    test(`a ChatGPT session that is not open and ${way} makes one sound`, async ({
      anvil, page, claudes, codex, folder
    }) => {
      await startBehindClaude(anvil, page, claudes, codex, folder)
      act(codex)
      await expectState(page, 'Hello', state)
      await expectInboxCount(page, 1)
      await expectBadge(anvil, 1)
      await expectSounds(anvil, 1)
    })
  }

  test('a request from a helper agent after the turn of ChatGPT makes a sound', async ({
    anvil, page, claudes, codex, folder
  }) => {
    await startBehindClaude(anvil, page, claudes, codex, folder)
    codex.answer('The helper continues.')
    await expectState(page, 'Hello', 'Ready')
    await page.waitForTimeout(SOUND_GAP_MS)
    askToRunInCodex(codex, 'one', 'helper')
    await expectState(page, 'Hello', 'Needs your answer')
    await expectInboxCount(page, 1)
    await expectBadge(anvil, 1)
    await expectSounds(anvil, 2)
  })

  test('the sound and the default provider do not change each other, also with older data', async ({
    launch, dataFolder
  }) => {
    const change = (statement: string) => {
      const database = new DatabaseSync(join(dataFolder, 'anvil-dev.db'))
      database.exec(statement)
      database.close()
    }
    async function openSettings() {
      const anvil = await launch()
      const page = await anvil.firstWindow()
      await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
      await clickMenuItem(anvil)
      return { anvil, page }
    }

    let { anvil, page } = await openSettings()
    await selectDefaultModel(page, 'GPT-6.1 Sol', 'ChatGPT')
    await showSection(page, 'Alerts')
    await expect(soundSwitch(page)).toBeChecked()
    await soundSwitch(page).click()
    await expect(soundSwitch(page)).not.toBeChecked()
    await anvil.close()

    ;({ anvil, page } = await openSettings())
    await expect(defaultModel(page)).toHaveAccessibleName('Model: GPT-6.1 Sol')
    await showSection(page, 'Alerts')
    await expect(soundSwitch(page)).not.toBeChecked()
    await anvil.close()

    change("DELETE FROM setting WHERE key = 'sound'")
    ;({ anvil, page } = await openSettings())
    await expect(defaultModel(page)).toHaveAccessibleName('Model: GPT-6.1 Sol')
    await showSection(page, 'Alerts')
    await expect(soundSwitch(page)).toBeChecked()
    await soundSwitch(page).click()
    await expect(soundSwitch(page)).not.toBeChecked()
    await showSection(page, 'General')
    await selectDefaultModel(page, 'Opus 5.6', 'Claude Code')
    await anvil.close()

    change("DELETE FROM setting WHERE key = 'agent'; ALTER TABLE session DROP COLUMN agent")
    ;({ anvil, page } = await openSettings())
    await expect(defaultModel(page)).toHaveAccessibleName('Model: Opus 5.6')
    await showSection(page, 'Alerts')
    await expect(soundSwitch(page)).not.toBeChecked()
  })
})
