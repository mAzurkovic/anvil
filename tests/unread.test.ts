import type { Page } from '@playwright/test'
import { expect, sendPrompt, startConversation, test } from './anvil'

const UNREAD_MS = 2000
const rows = (page: Page) => page.locator('.messages > *')

test.beforeEach(({ anvil, page, claude, folder }) => startConversation(anvil, page, claude, folder))

test('shows the notes of Claude on its work, and no empty thinking', async ({ page, claude }) => {
  claude.openNote()
  claude.completeNote('')
  claude.openNote()
  claude.addNote('The checks ')
  await expect(page.locator('.answer')).toHaveText('The checks')
  claude.addNote('passed.')
  claude.completeNote('The checks passed.\n\n')
  await expect(page.locator('.answer')).toHaveText('The checks passed.')
  claude.startAction('a', 'Bash', { command: 'npm test', description: 'Run the tests' })
  await expect(rows(page)).toHaveText(['Hello', 'The checks passed.', /Run the tests/])
  claude.completeAction('a', 'ok')
  claude.openText()
  claude.addText('Done')
  claude.answer('Done')
  await expect(rows(page)).toHaveText(['Hello', /^Worked for/, 'Done'])
})

test('a command moves to the background while a message waits', async ({ page, claude }) => {
  claude.startAction('a', 'Bash', { command: 'npm test' })
  await expect(page.locator('.work-status')).toContainText('Running a command')
  await page.waitForTimeout(UNREAD_MS + 500)
  expect(claude.movesToBackground).toBe(0)
  const sent = Date.now()
  await sendPrompt(page, claude, 'Status?')
  await expect.poll(() => claude.movesToBackground).toBe(1)
  expect(Date.now() - sent).toBeGreaterThan(UNREAD_MS - 500)
  expect(claude.promptsBeforeStop).toEqual([])
  claude.completeAction('a', 'Command running in background')
  claude.startAction('b', 'Bash', { command: 'npm run build' })
  await expect(page.locator('.work-status')).toContainText('Running a command')
  await page.waitForTimeout(UNREAD_MS + 500)
  expect(claude.movesToBackground).toBe(1)
})

test('a message sent before the command starts also moves it', async ({ page, claude }) => {
  await sendPrompt(page, claude, 'Status?')
  await page.waitForTimeout(UNREAD_MS + 500)
  expect(claude.movesToBackground).toBe(0)
  claude.startAction('a', 'Bash', { command: 'npm test' })
  await expect.poll(() => claude.movesToBackground).toBe(1)
})

test('a short command, and the command of a new turn, stay as they are', async ({ page, claude }) => {
  claude.startAction('a', 'Bash', { command: 'ls' })
  await sendPrompt(page, claude, 'Status?')
  claude.completeAction('a', 'ok')
  claude.answer('All is well')
  await expect(page.locator('.work-status')).toHaveCount(0)
  await sendPrompt(page, claude, 'Go on')
  claude.begin()
  claude.startAction('b', 'Bash', { command: 'npm test' })
  await page.waitForTimeout(UNREAD_MS + 500)
  expect(claude.movesToBackground).toBe(0)
})

test('the reply to a message during the turn stays when the turn ends', async ({ page, claude }) => {
  claude.completeText('I run the tests.')
  claude.startAction('a', 'Bash', { command: 'npm test' })
  await sendPrompt(page, claude, 'Status?')
  claude.completeAction('a', 'ok')
  claude.completeNote('The tests passed.')
  claude.completeText('Now I build.')
  claude.startAction('b', 'Bash', { command: 'npm run build' })
  claude.completeAction('b', 'ok')
  claude.answer('Done')
  await expect(rows(page)).toHaveText(['Hello', /^Worked for/, 'Status?', 'The tests passed.', 'Done'])
})
