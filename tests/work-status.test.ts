import type { Page } from '@playwright/test'
import { expect, startConversation, test } from './anvil'

const status = (page: Page) => page.getByRole('status')
const dot = (page: Page) => page.locator('.tab .state, .tabs .state').first()
const task = (id: string, description: string, ambient = false) => ({ task_id: id, task_type: 'local_agent', description, ambient })

test.beforeEach(({ anvil, page, claude }) => startConversation(anvil, page, claude, '/'))

test('shows what Claude does and for how long, above the prompt box', async ({ page, claude }) => {
  await expect(status(page)).toHaveText(/^Thinking\d+s$/)
  await expect(status(page)).toHaveText(/^Thinking[3-9]s$/)
  claude.openText()
  await expect(status(page)).toContainText('Writing')
  claude.completeText('I run the tests.')
  claude.startAction('a', 'Bash', { command: 'npm test' })
  await expect(status(page)).toContainText('Running a command')
  claude.completeAction('a', 'ok')
  claude.startAction('b', 'Agent', { prompt: 'Look' })
  await expect(status(page)).toContainText('Waiting for a subagent')
  claude.completeAction('b', 'ok')
  claude.send({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 10, retry_delay_ms: 600, error_status: null, error: 'unknown' })
  await expect(status(page)).toContainText('No answer from Claude. Trying again')
  const [line, box] = await Promise.all([status(page), page.locator('.prompt-box')].map((part) => part.boundingBox()))
  expect(line!.y + line!.height).toBeLessThanOrEqual(box!.y)
  claude.end()
  await expect(status(page)).toHaveCount(0)
})

test('stays in view when the user scrolls up', async ({ page, claude }) => {
  claude.completeText('line\n\n'.repeat(100))
  await page.locator('.chat').hover()
  await page.mouse.wheel(0, -5000)
  await expect(status(page)).toBeInViewport()
})

test('shows a subagent that continues after the turn, also with the dot', async ({ page, claude }) => {
  const send = (tasks: object[]) => claude.send({ type: 'system', subtype: 'background_tasks_changed', tasks })
  send([task('1', 'Review the code'), task('2', 'Run the tests'), task('3', 'Watch', true)])
  claude.answer('I wait for them.')
  await expect(status(page)).toHaveText('Still running in the background: Review the code and 1 more')
  await expect(dot(page)).toHaveAttribute('aria-label', 'Working')
  await expect(page.locator('.sidebar .working-dot').first()).toBeVisible()
  send([task('2', 'Run the tests')])
  await expect(status(page)).toHaveText('Still running in the background: Run the tests')
  send([task('3', 'Watch', true)])
  await expect(status(page)).toHaveCount(0)
  await expect(page.locator('.working-dot')).toHaveCount(0)
})

test('ends when Claude Code stops', async ({ page, claude }) => {
  claude.send({ type: 'system', subtype: 'background_tasks_changed', tasks: [task('1', 'Review the code')] })
  claude.answer('Done')
  await expect(status(page)).toContainText('Review the code')
  claude.exit(0)
  await expect(status(page)).toHaveCount(0)
})
