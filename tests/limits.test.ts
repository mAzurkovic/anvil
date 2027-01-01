import type { Page } from '@playwright/test'
import { expect, quitForShutdown, selectFolder, selectModel, sendPrompt, startConversation, test } from './anvil'

const notice = (page: Page) => page.locator('.messages .notice')
const answers = (page: Page) => page.locator('.answer')
const continueButton = (page: Page) => notice(page).getByRole('button', { name: 'Continue', exact: true })

test.describe('capacity limit banner across providers', () => {
  test.use({ antigravityInstalled: true, codexInstalled: true })

  test('shows Antigravity quota text as one banner with reset countdown, and keeps normal answers as text', async ({
    anvil, page, antigravity, folder
  }) => {
    await selectFolder(anvil, page, folder)
    await selectModel(page, 'Gemini Neon', 'Antigravity')
    await sendPrompt(page, antigravity, 'Finish the refactor')
    antigravity.update({
      sessionUpdate: 'agent_message_chunk',
      messageId: 'm1',
      content: {
        type: 'text',
        text: '⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 1h24m15s.'
      }
    })
    antigravity.update({
      sessionUpdate: 'agent_message_chunk',
      messageId: 'm2',
      content: {
        type: 'text',
        text: '⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 1h23m55s.'
      }
    })
    antigravity.end()

    await expect(answers(page)).toHaveCount(0)
    await expect(notice(page)).toHaveCount(1)
    await expect(notice(page)).toContainText(
      'Individual quota reached. Please upgrade your subscription to increase your limits.'
    )
    await expect(notice(page)).not.toContainText('⚠')
    await expect(notice(page).locator('.notice-reset')).toHaveText(/^Resets in 1h 2[34]m$/)
    await expect(continueButton(page)).toHaveCount(0)

    await notice(page).getByRole('button', { name: 'Dismiss' }).click()
    await expect(notice(page)).toHaveCount(0)

    await sendPrompt(page, antigravity, 'Explain rate limits')
    antigravity.answer('To handle rate limit exceeded errors in Express, return HTTP 429 with a Retry-After header.')
    await expect(notice(page)).toHaveCount(0)
    await expect(answers(page)).toHaveText(
      'To handle rate limit exceeded errors in Express, return HTTP 429 with a Retry-After header.'
    )
  })

  test('shows Continue when an Antigravity limit resets mid-task, and resumes after restart too', async ({
    launch, antigravity, folder
  }) => {
    let anvil = await launch()
    let page = await anvil.firstWindow()
    await selectFolder(anvil, page, folder)
    await selectModel(page, 'Gemini Neon', 'Antigravity')
    await sendPrompt(page, antigravity, 'Implement search')
    antigravity.chunk('⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 2s.')
    antigravity.end()

    await expect(notice(page)).toHaveCount(1)
    await expect(continueButton(page)).toHaveCount(0)
    await expect(notice(page).locator('.notice-reset')).toHaveText('Limit reset.')
    await expect(continueButton(page)).toBeVisible()

    await quitForShutdown(anvil)
    anvil = await launch()
    page = await anvil.firstWindow()
    await expect(notice(page).locator('.notice-reset')).toHaveText('Limit reset.')
    await expect(continueButton(page)).toBeVisible()

    await continueButton(page).click()
    await expect(continueButton(page)).toHaveCount(0)
    await expect.poll(() => antigravity.prompts).toEqual(['Implement search', 'Continue'])
    antigravity.answer('Resumed and done')
    await expect(answers(page)).toHaveText('Resumed and done')
    await expect(continueButton(page)).toHaveCount(0)
  })

  test('shows the same banner and Continue button for Claude and Codex', async ({
    anvil, page, claude, codex, folder
  }) => {
    await startConversation(anvil, page, claude, folder)
    claude.fail("You've hit your limit · resets in 1s")
    await expect(notice(page)).toContainText("You've hit your limit")
    await expect(notice(page).locator('.notice-reset')).toHaveText('Limit reset.')
    await expect(continueButton(page)).toBeVisible()
    await continueButton(page).click()
    await expect.poll(() => claude.prompts.map(({ text }) => text)).toEqual(['Hello', 'Continue'])
    claude.answer('Back on track')
    await expect(answers(page)).toHaveText('Back on track')
    await expect(continueButton(page)).toHaveCount(0)

    await page.locator('.tabs .add').click()
    await expect(page.locator('.tab-name[aria-current="true"] .tab-title')).toHaveText('New session')
    await selectModel(page, 'GPT-6.1 Sol', 'ChatGPT')
    await sendPrompt(page, codex, 'Check tests')
    codex.end({ message: "You've hit your usage limit. Resets in 1s.", codexErrorInfo: 'usageLimitExceeded' })
    await expect(notice(page).filter({ visible: true })).toContainText("You've hit your usage limit.")
    await expect(notice(page).filter({ visible: true }).locator('.notice-reset')).toHaveText('Limit reset.')
    await expect(continueButton(page).filter({ visible: true })).toBeVisible()
    await continueButton(page).filter({ visible: true }).click()
    await expect.poll(() => codex.prompts).toEqual(['Check tests', 'Continue'])
    codex.answer('Tests pass')
    await expect(answers(page).filter({ visible: true })).toHaveText('Tests pass')
  })

  test('shows Continue for Codex when failure check finishes late or turn/started arrives after turn/completed', async ({
    anvil, page, codex, folder
  }) => {
    codex.replies['account/read'] = () =>
      new Promise((resolve) =>
        setTimeout(() => resolve({ account: { type: 'apiKey' }, requiresOpenaiAuth: true }), 80)
      )
    await selectFolder(anvil, page, folder)
    await selectModel(page, 'GPT-6.1 Sol', 'ChatGPT')
    await sendPrompt(page, codex, 'Check tests')
    const id = codex.turn!
    codex.turn = undefined
    codex.notify('turn/completed', {
      turn: {
        id,
        error: { message: "You've hit your usage limit. Resets in 1s.", codexErrorInfo: 'usageLimitExceeded' }
      }
    })
    codex.notify('turn/started', { turn: { id } })

    await expect(notice(page)).toContainText("You've hit your usage limit.")
    await expect(notice(page).locator('.notice-reset')).toHaveText('Limit reset.')
    await expect(continueButton(page)).toBeVisible()
    await continueButton(page).click()
    await expect.poll(() => codex.prompts).toEqual(['Check tests', 'Continue'])
  })
})
