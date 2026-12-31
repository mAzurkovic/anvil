import type { ElectronApplication, Page } from '@playwright/test'
import { basename, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  chooseInFolderWindow,
  confirmClose,
  expect,
  FakeClaude,
  isRunning,
  quitForShutdown,
  sendPrompt,
  startConversation,
  startNext,
  test as base
} from './anvil'

const test = base.extend<{ second: FakeClaude }>({
  second: async ({ anvil, page, claude, claudes, folder }, use) => {
    await startConversation(anvil, page, claude, folder)
    await use(await startNext(page, claudes, 'Second'))
  }
})

const tabs = (page: Page) => page.locator('.tab-name')
const rows = (page: Page) => page.locator('.sidebar-sessions .sidebar-name')
const workspaceRows = (page: Page) => page.locator('.sidebar-row:has(> .arrow)')
const arrows = (page: Page) => page.locator('.arrow')
const front = (page: Page) => page.locator('.tab-name[aria-current="true"] .tab-title')
const allow = (page: Page) => page.getByRole('button', { name: 'Allow' }).filter({ visible: true })
const question = (page: Page) => page.getByRole('region', { name: 'Start a new conversation?' })
const lost = 'No conversation found with session ID: conversation-1'

function statesOf(elements: ReturnType<typeof tabs>) {
  return elements.evaluateAll((all) =>
    all.map((element) => element.querySelector('.state')?.getAttribute('aria-label') ?? null)
  )
}

async function expectStates(page: Page, states: (string | null)[]) {
  await expect.poll(() => statesOf(tabs(page))).toEqual(states)
  expect(await statesOf(rows(page))).toEqual(states)
}

async function expectWorkspaces(page: Page, states: (string | null)[]) {
  await expect.poll(() => statesOf(workspaceRows(page))).toEqual(states)
}

async function open(page: Page, title: string) {
  await tabs(page).filter({ hasText: title }).click()
  await expect(front(page)).toHaveText(title)
}

async function restart(anvil: ElectronApplication, launch: () => Promise<ElectronApplication>) {
  await quitForShutdown(anvil)
  return (await launch()).firstWindow()
}

test('shows work, and a green dot until the user opens the ready session', async ({ page, claude, second }) => {
  await expectStates(page, ['Working', 'Working'])
  claude.answer('Hi')
  await expectStates(page, ['Ready', 'Working'])
  second.answer('Hi')
  await expectStates(page, ['Ready', null])
  await open(page, 'Hello')
  await expectStates(page, [null, null])
  await open(page, 'Second')
  await expectStates(page, [null, null])
})

test('shows nothing for a new session', async ({ page }) => {
  await expect(front(page)).toHaveText('New session')
  await expectStates(page, [null])
  await expectWorkspaces(page, [null])
})

for (const [way, act] of [
  ['a keyboard shortcut', (page: Page) => page.keyboard.press('Meta+1')],
  ['the close of the session next to it', async (page: Page) => {
    await page.keyboard.press('Meta+w')
    await confirmClose(page)
  }],
  ['its row in the sidebar', (page: Page) => rows(page).first().click()]
] as const) {
  test(`removes the green dot when the session opens with ${way}`, async ({ page, claude, second }) => {
    claude.answer('Hi')
    await expectStates(page, ['Ready', 'Working'])
    await act(page)
    await expect(front(page)).toHaveText('Hello')
    await expect.poll(async () => (await statesOf(tabs(page)))[0]).toBe(null)
    expect((await statesOf(rows(page)))[0]).toBe(null)
  })
}

test('works until Claude has read all messages', async ({ page, claude, claudes, second }) => {
  claudes.push(claude)
  await open(page, 'Hello')
  await sendPrompt(page, claude, 'Next')
  await open(page, 'Second')
  claude.answer('One', 1)
  second.answer('Hi')
  await expectStates(page, ['Working', null])
  claude.answer('Two')
  await expectStates(page, ['Ready', null])
})

test('works on a turn that no message from the user started', async ({ page, claude, second }) => {
  claude.answer('Hi')
  await open(page, 'Hello')
  await open(page, 'Second')
  await expectStates(page, [null, 'Working'])
  claude.begin()
  await expectStates(page, ['Working', 'Working'])
  claude.end()
  await expectStates(page, ['Ready', 'Working'])
})

test('shows the green dot after an error, after a stop and when Claude Code ends', async ({ page, claude, claudes, second }) => {
  const third = await startNext(page, claudes, 'Third')
  await startNext(page, claudes, 'Fourth')
  claude.fail('API Error: overloaded')
  second.endStopped()
  third.exit(1)
  await expectStates(page, ['Ready', 'Ready', 'Ready', 'Working'])
})

test('shows no new green dot when Claude Code ends after its turn', async ({ page, claude, second }) => {
  claude.answer('Hi')
  await expectStates(page, ['Ready', 'Working'])
  await open(page, 'Hello')
  await open(page, 'Second')
  claude.exit(0)
  await expect.poll(() => isRunning(claude.starts[0].pid)).toBe(false)
  await page.waitForTimeout(300)
  second.answer('Hi')
  await expectStates(page, [null, null])
})

test.describe('open approvals', () => {
  test.beforeEach(async ({ page, claude, second }) => {
    claude.askToRun('one', 'Bash', { command: 'one' })
    claude.askToRun('two', 'Bash', { command: 'two' })
    await expectStates(page, ['Needs your answer', 'Working'])
    await open(page, 'Hello')
  })

  test('keep the blue dot until none is open', async ({ page, claude }) => {
    await expectStates(page, ['Needs your answer', 'Working'])
    await allow(page).first().click()
    await expect(allow(page)).toHaveCount(1)
    await expectStates(page, ['Needs your answer', 'Working'])
    await allow(page).click()
    await expectStates(page, ['Working', 'Working'])
    claude.answer('Hi')
    await expectStates(page, [null, 'Working'])
  })

  test('keep the state when the user sends a message, and the Stop button', async ({ page, claude, claudes }) => {
    claudes.push(claude)
    await sendPrompt(page, claude, 'Next')
    await expectStates(page, ['Needs your answer', 'Working'])
    await page.getByRole('button', { name: 'Stop' }).filter({ visible: true }).click()
    await expect.poll(() => claude.promptsBeforeStop.length).toBe(1)
  })

  test('end with the turn, or when Claude Code withdraws them', async ({ page, claude }) => {
    await open(page, 'Second')
    claude.withdrawApproval('one')
    claude.withdrawApproval('two')
    await expectStates(page, ['Working', 'Working'])
    claude.askToRun('three', 'Bash', { command: 'three' })
    await expectStates(page, ['Needs your answer', 'Working'])
    claude.end()
    await expectStates(page, ['Ready', 'Working'])
  })
})

test.describe('question about a new conversation', () => {
  test.beforeEach(async ({ page, claude, claudes, second }) => {
    second.answer('Hi')
    claude.exit(3)
    await expectStates(page, ['Ready', null])
    claudes.push(claude)
    await open(page, 'Hello')
    await sendPrompt(page, claude, 'Next')
    await open(page, 'Second')
    claude.failToContinue(lost)
    await expectStates(page, ['Needs your answer', null])
    await open(page, 'Hello')
    await expect(question(page)).toBeVisible()
    await expectStates(page, ['Needs your answer', null])
  })

  test('is ready after Cancel', async ({ page }) => {
    await expect(page.getByRole('button', { name: 'Stop' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expectStates(page, [null, null])
  })

  test('works after the start of a new conversation', async ({ page }) => {
    await page.getByRole('button', { name: 'Start new conversation' }).click()
    await expectStates(page, ['Working', null])
  })

  test('shows the green dot after a restart', async ({ anvil, page, launch }) => {
    await open(page, 'Second')
    await expectStates(await restart(anvil, launch), ['Ready', null])
  })
})

test('a workspace shows its most important state, also when it is collapsed', async ({ anvil, page, claude, claudes, folder, second }) => {
  await expectWorkspaces(page, ['Working'])
  claude.answer('Hi')
  await expectWorkspaces(page, ['Ready'])
  second.askToRun('ask', 'Bash', { command: 'ls' })
  await expectWorkspaces(page, ['Needs your answer'])
  await arrows(page).click()
  await expectWorkspaces(page, ['Needs your answer'])
  await expect(page.locator('.count')).toHaveText('2')
  const dot = (await workspaceRows(page).getByRole('img').boundingBox())!
  expect(dot.x).toBeGreaterThan((await page.locator('.count').boundingBox())!.x)
  expect(dot.x).toBeLessThan((await page.locator('.options').boundingBox())!.x)

  await page.locator('.sidebar .add').click()
  await chooseInFolderWindow(anvil, [folder])
  await page.locator('button.folder').filter({ visible: true }).click()
  await expect(page.getByRole('button', { name: folder })).toBeVisible()
  await expectWorkspaces(page, ['Needs your answer', null])
  const third = new FakeClaude('conversation-3')
  claudes.push(third)
  await sendPrompt(page, third, 'Third')
  third.begin()
  second.answer('Hi')
  await expectWorkspaces(page, ['Ready', 'Working'])

  await page.getByRole('button', { name: `Options for ${basename(folder)}` }).first().click()
  await page.getByRole('button', { name: 'Rename', exact: true }).filter({ visible: true }).click()
  await expect(page.getByRole('textbox', { name: 'Workspace name' })).toBeFocused()
  await expectWorkspaces(page, ['Ready', 'Working'])
})

test.describe('after a restart', () => {
  test('shows the old green dots and one for each interrupted session', async ({ anvil, page, claude, claudes, launch, second }) => {
    const third = await startNext(page, claudes, 'Third')
    await startNext(page, claudes, 'Fourth')
    const last = await startNext(page, claudes, 'Last')
    claude.answer('Hi')
    third.askToRun('ask', 'Bash', { command: 'ls' })
    last.answer('Hi')
    await expectStates(page, ['Ready', 'Working', 'Needs your answer', 'Working', null])
    const after = await restart(anvil, launch)
    await expectStates(after, ['Ready', 'Ready', 'Ready', 'Ready', null])
    await expectWorkspaces(after, ['Ready'])
  })

  test('shows no dot for the interrupted session in front and for an opened one', async ({ anvil, page, claude, launch, second }) => {
    claude.answer('Hi')
    await expectStates(page, ['Ready', 'Working'])
    await open(page, 'Hello')
    await open(page, 'Second')
    await expectStates(await restart(anvil, launch), [null, null])
  })

  test('shows no dot for sessions of an earlier version, until their next turn', async ({ anvil, page, claude, claudes, dataFolder, launch, second }) => {
    claude.answer('Hi')
    second.answer('Hi')
    await expectStates(page, ['Ready', null])
    await anvil.close()
    const database = new DatabaseSync(join(dataFolder, 'anvil-dev.db'))
    database.exec('ALTER TABLE session DROP COLUMN unread; ALTER TABLE session DROP COLUMN updatedAt')
    database.close()
    const after = await (await launch()).firstWindow()
    await expectStates(after, [null, null])
    await expect(after.locator('.age')).toHaveCount(0)
    claudes.push(claude)
    await open(after, 'Hello')
    await sendPrompt(after, claude, 'Next')
    await open(after, 'Second')
    claude.answer('Again')
    await expectStates(after, ['Ready', null])
  })
})

test('a reload keeps all states', async ({ page, claude, claudes, second }) => {
  await startNext(page, claudes, 'Third')
  claude.answer('Hi')
  second.askToRun('ask', 'Bash', { command: 'ls' })
  await expectStates(page, ['Ready', 'Needs your answer', 'Working'])
  await page.reload()
  await expectStates(page, ['Ready', 'Needs your answer', 'Working'])
})

test('shows the state of a session while the user changes its name', async ({ page, second }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const left = (selector: string) =>
    page.locator('.sidebar-sessions').locator(selector).last().evaluate((element) => element.getBoundingClientRect().left)
  const dot = await left('.state')
  const name = await left('.sidebar-text')
  await page.getByRole('button', { name: 'Rename Second' }).click()
  await expect(page.getByRole('textbox', { name: 'Session name' })).toBeFocused()
  await expect(page.locator('.sidebar-row:has(input)').getByRole('img', { name: 'Working' })).toBeVisible()
  expect(await left('.state')).toBe(dot)
  expect(await left('input')).toBe(name - 5)
  second.answer('Hi')
  await expect(page.locator('.sidebar-row:has(input)').getByRole('img')).toHaveCount(0)
  expect(await left('input')).toBe(name - 5)
})

test('stops the motion of Working, but not of a question, while a different app is active', async ({ page, claudes, second }) => {
  await startNext(page, claudes, 'Third')
  second.askToRun('ask', 'Bash', { command: 'ls' })
  const dot = rows(page).getByRole('img', { name: 'Working' }).last()
  const text = page.locator('.working').filter({ visible: true })
  const needs = rows(page).getByRole('img', { name: 'Needs your answer' })
  const textDot = () => text.evaluate((element) => getComputedStyle(element, '::before').animationName)
  const setActive = (active: boolean) =>
    page.evaluate((active) => {
      document.hasFocus = () => active
      window.dispatchEvent(new Event(active ? 'focus' : 'blur'))
    }, active)

  await setActive(false)
  await expect(dot).toHaveCSS('animation-name', 'none')
  await expect(text).toHaveCSS('animation-name', 'none')
  expect(await textDot()).toBe('none')
  await expect(text).toHaveText('Working')
  await expect(dot).toBeVisible()
  await expect(needs).toHaveCSS('animation-name', 'blink')

  await setActive(true)
  await expect(dot).toHaveCSS('animation-name', 'breathe')
  await expect(text).toHaveCSS('animation-name', 'glow')
  expect(await textDot()).toBe('breathe')
})

test('has the look of the design, aligned names, a tooltip and no motion when macOS reduces it', async ({ page, claude, claudes, second }) => {
  await startNext(page, claudes, 'Third')
  claude.answer('Hi')
  second.askToRun('ask', 'Bash', { command: 'ls' })
  await expectStates(page, ['Ready', 'Needs your answer', 'Working'])
  await page.keyboard.press('Meta+t')
  await expect(front(page)).toHaveText('New session')
  const [ready, needs, working] = ['Ready', 'Needs your answer', 'Working'].map((name) =>
    rows(page).getByRole('img', { name })
  )
  await expect(ready).toHaveCSS('background-color', 'rgb(31, 138, 91)')
  await expect(ready).toHaveCSS('animation-name', 'blink')
  await expect(ready).toHaveCSS('animation-iteration-count', '3')
  await expect(needs).toHaveCSS('background-color', 'rgb(37, 99, 235)')
  await expect(needs).toHaveCSS('animation-name', 'blink')
  await expect(working).toHaveCSS('background-color', 'rgb(123, 132, 144)')
  await expect(working).toHaveCSS('animation-name', 'breathe')
  await expect(working).toHaveCSS('animation-iteration-count', 'infinite')
  const text = page.locator('.work-dots i').first()
  await expect(text).toHaveCSS('animation-name', 'bounce')
  await expect(needs).toHaveAttribute('title', 'Needs your answer')

  const lefts = await rows(page)
    .locator('.sidebar-text')
    .evaluateAll((names) => names.map((name) => name.getBoundingClientRect().left))
  expect(new Set(lefts).size).toBe(1)
  const gaps = await tabs(page).evaluateAll((all) =>
    all.map((tab) =>
      tab.querySelector('.tab-title')!.getBoundingClientRect().left - tab.getBoundingClientRect().left
    )
  )
  expect(gaps).toEqual([27, 27, 27, 10])

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(ready).toHaveCSS('animation-name', 'none')
  await expect(needs).toHaveCSS('animation-name', 'none')
  await expect(working).toHaveCSS('animation-name', 'none')
  await expect(text).toHaveCSS('animation-name', 'none')
  await expect(needs).toBeVisible()
})
