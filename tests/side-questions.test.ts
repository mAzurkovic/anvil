import type { Page } from '@playwright/test'
import { expect, FakeClaude, quitForShutdown, startConversation, test } from './anvil'

const message = (page: Page) => page.getByRole('textbox', { name: 'Message' }).filter({ visible: true })
const side = (page: Page) => page.locator('.side')
const result = (page: Page) => side(page).getByRole('status')

async function ask(page: Page, claude: FakeClaude, question: string) {
  const count = claude.sideQuestions.length
  await message(page).fill(`/btw ${question}`)
  await message(page).press('Enter')
  await expect.poll(() => claude.sideQuestions.length).toBe(count + 1)
}

test.beforeEach(({ anvil, page, claude, folder }) => startConversation(anvil, page, claude, folder))

test('shows the answer while the command continues, and sends no prompt', async ({ page, claude }) => {
  claude.startAction('a', 'Bash', { command: 'npm test' })
  await ask(page, claude, 'How long\nwill this take?')
  expect(claude.sideQuestions[0].question).toBe('How long\nwill this take?')
  await expect(message(page)).toHaveValue('')
  await expect(result(page)).toHaveText('Answering')
  claude.answerSideQuestion('About **5** minutes.')
  await expect(result(page)).toHaveText('About 5 minutes.')
  await expect(result(page).locator('strong')).toHaveText('5')
  await expect(page.locator('.work-status')).toContainText('Running a command')
  await expect(page.locator('.action-result')).toHaveText('running')
  expect(claude.prompts).toHaveLength(1)
  expect(claude.promptsBeforeStop).toEqual([])
  claude.completeAction('a', 'ok')
  claude.answer('Done')
  await expect(page.locator('.messages > *')).toHaveText([
    'Hello', /^Worked for/, /^Side question.*How long\s+will this take\?About 5 minutes\.$/, 'Done'
  ])
})

test('gives each answer to its own question', async ({ page, claude }) => {
  await ask(page, claude, 'One?')
  await ask(page, claude, 'Two?')
  claude.answerSideQuestion('Second', 1)
  await expect(result(page)).toHaveText(['Answering', 'Second'])
  claude.answerSideQuestion('First', 0)
  await expect(result(page)).toHaveText(['First', 'Second'])
})

test('can be asked while an approval waits, and the approval stays', async ({ page, claude }) => {
  claude.askToRun('a', 'Bash', { command: 'npm test' })
  await expect(page.locator('.approval')).toBeVisible()
  await ask(page, claude, 'Why?')
  claude.answerSideQuestion('To check it.')
  await expect(result(page)).toHaveText('To check it.')
  await expect(page.locator('.approval')).toBeVisible()
  expect(claude.answers).toEqual([])
})

test('shows why there is no answer', async ({ page, claude }) => {
  await ask(page, claude, 'One?')
  claude.answerSideQuestion(null)
  await expect(result(page)).toHaveText('No answer: Claude Code gave no answer.')
  await ask(page, claude, 'Two?')
  claude.exit(1, 'It broke')
  await expect(result(page).last()).toContainText('No answer: ')
})

test('a message with no question, and other text, go to Claude as typed', async ({ page, claude }) => {
  for (const text of ['/btw', 'see /btw this', '/btwx this']) {
    await message(page).fill(text)
    await message(page).press('Enter')
    await expect.poll(() => claude.prompts.at(-1)!.text).toBe(text)
  }
  await expect(side(page)).toHaveCount(0)
})

test('is in the list of commands and in the hint only while it helps', async ({ page, claude }) => {
  await expect(message(page)).toHaveAttribute('placeholder', 'Reply, or type /btw to ask a quick question')
  await message(page).pressSequentially('/bt')
  await expect(page.locator('.completion')).toContainText('/btw <question>')
  await message(page).press('Enter')
  await expect(message(page)).toHaveValue('/btw ')
  await message(page).fill('')
  claude.answer('Done')
  await expect(message(page)).toHaveAttribute('placeholder', 'Reply')
  await page.keyboard.press('Meta+t')
  await expect(message(page)).toHaveAttribute('placeholder', 'Describe a task or ask a question')
  await message(page).pressSequentially('/')
  await expect(page.locator('.completion').first()).toBeVisible()
  await expect(page.locator('.completion', { hasText: '/btw' })).toHaveCount(0)
})

test('comes back with the up arrow', async ({ page, claude }) => {
  await ask(page, claude, 'Why?')
  await expect(side(page)).toBeVisible()
  await message(page).press('ArrowUp')
  await expect(message(page)).toHaveValue('/btw Why?')
})

test('works after a restart without a new turn, and an open question has no answer', async ({ anvil, page, claude, claudes, launch }) => {
  claude.answer('Done')
  await expect(page.locator('.answer')).toHaveText('Done')
  await ask(page, claude, 'One?')
  await quitForShutdown(anvil)
  const next = new FakeClaude()
  claudes.push(next)
  const again = await (await launch()).firstWindow()
  await expect(result(again)).toHaveText('No answer: Anvil quit before the answer.')
  await ask(again, next, 'Two?')
  expect(next.starts[0].args.join(' ')).toContain('conversation-1')
  next.answerSideQuestion('Yes')
  await expect(result(again).last()).toHaveText('Yes')
  await expect(again.locator('.work-status')).toHaveCount(0)
  expect(next.prompts).toEqual([])
})

test('a lost conversation shows no answer, and does not ask for a new conversation yet', async ({ anvil, page, claude, claudes, launch }) => {
  claude.answer('Done')
  await expect(page.locator('.answer')).toHaveText('Done')
  await quitForShutdown(anvil)
  const next = new FakeClaude()
  claudes.push(next)
  const again = await (await launch()).firstWindow()
  await ask(again, next, 'Two?')
  next.failToContinue('No conversation found with session ID: conversation-1')
  await expect(result(again)).toContainText('No answer: ')
  await expect(again.locator('.question')).toHaveCount(0)
})

test('keeps an added picture for the next message', async ({ page, claude }) => {
  await message(page).evaluate(async (field) => {
    const canvas = document.createElement('canvas')
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve))
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File([blob!], 'a.png', { type: 'image/png' }))
    field.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  await expect(page.locator('.prompt-box img')).toHaveCount(1)
  await ask(page, claude, 'Why?')
  await expect(side(page)).toBeVisible()
  await expect(page.locator('.prompt-box img')).toHaveCount(1)
})
