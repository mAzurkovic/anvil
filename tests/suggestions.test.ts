import type { Page } from '@playwright/test'
import { expect, sendPrompt, startConversation, test } from './anvil'

const message = (page: Page) => page.getByRole('textbox', { name: 'Message' }).filter({ visible: true })
const hint = (page: Page) => page.locator('.suggestion-key').filter({ visible: true })

test.beforeEach(({ anvil, page, claude, folder }) => startConversation(anvil, page, claude, folder))

test('Tab writes the suggestion in the prompt box, and the next Tab moves the focus', async ({ page, claude }) => {
  expect(claude.initialize?.promptSuggestions).toBe(true)
  await expect(message(page)).toHaveAttribute('placeholder', 'Reply, or type /btw to ask a quick question')
  claude.answer('Hi')
  claude.suggest('Run the tests')
  await expect(message(page)).toHaveAttribute('placeholder', 'Run the tests')
  await expect(hint(page)).toHaveText('Tab')
  await message(page).press('Shift+Tab')
  await expect(message(page)).toHaveValue('')
  await message(page).press('Tab')
  await expect(message(page)).toHaveValue('Run the tests')
  await expect(message(page)).toBeFocused()
  await expect(hint(page)).toHaveCount(0)
  expect(claude.prompts).toHaveLength(1)
  await message(page).press('Tab')
  await expect(message(page)).not.toBeFocused()
  await message(page).press('Enter')
  await expect.poll(() => claude.prompts.at(-1)!.text).toBe('Run the tests')
})

test('a click on the hint writes the suggestion', async ({ page, claude }) => {
  claude.answer('Hi')
  claude.suggest('Run the tests')
  await page.getByRole('button', { name: 'Use the suggestion' }).click()
  await expect(message(page)).toHaveValue('Run the tests')
  await expect(message(page)).toBeFocused()
  expect(claude.prompts).toHaveLength(1)
})

test('goes away while the user writes, and with the next message', async ({ page, claude }) => {
  claude.answer('Hi')
  claude.suggest('Run the tests')
  await expect(hint(page)).toBeVisible()
  await message(page).fill('No')
  await expect(hint(page)).toHaveCount(0)
  await message(page).fill('')
  await expect(hint(page)).toBeVisible()
  await sendPrompt(page, claude, 'Something else')
  await expect(message(page)).toHaveAttribute('placeholder', 'Reply, or type /btw to ask a quick question')
})

test('is ignored when it arrives after the next message', async ({ page, claude }) => {
  claude.answer('Hi')
  await sendPrompt(page, claude, 'Next')
  claude.suggest('Too late')
  claude.completeText('Working on it')
  await expect(page.getByText('Working on it')).toBeVisible()
  claude.end()
  await expect(page.getByRole('status')).toHaveCount(0)
  await expect(message(page)).toHaveAttribute('placeholder', 'Reply')
})

test('stays with its own session', async ({ page, claude }) => {
  claude.answer('Hi')
  claude.suggest('Run the tests')
  await expect(hint(page)).toBeVisible()
  await page.keyboard.press('Meta+t')
  await expect(message(page)).toHaveAttribute('placeholder', 'Describe a task or ask a question')
  await page.keyboard.press('Meta+1')
  await expect(message(page)).toHaveAttribute('placeholder', 'Run the tests')
})
