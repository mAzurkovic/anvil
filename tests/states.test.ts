import type { ElectronApplication, Page } from '@playwright/test'
import { basename } from 'node:path'
import {
  chooseInFolderWindow,
  expect,
  FakeClaude,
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

test('shows the green dot after an error, after a stop and when Claude Code ends', async ({ page, claude, claudes, second }) => {
  const third = await startNext(page, claudes, 'Third')
  await startNext(page, claudes, 'Fourth')
  claude.fail('API Error: overloaded')
  second.endStopped()
  third.exit(1)
  await expectStates(page, ['Ready', 'Ready', 'Ready', 'Working'])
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
})

test('a reload keeps all states', async ({ page, claude, claudes, second }) => {
  await startNext(page, claudes, 'Third')
  claude.answer('Hi')
  second.askToRun('ask', 'Bash', { command: 'ls' })
  await expectStates(page, ['Ready', 'Needs your answer', 'Working'])
  await page.reload()
  await expectStates(page, ['Ready', 'Needs your answer', 'Working'])
})
