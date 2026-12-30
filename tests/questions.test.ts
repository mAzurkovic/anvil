import type { Page } from '@playwright/test'
import { expect, startConversation, test } from './anvil'

const card = (page: Page) => page.getByRole('form', { name: 'Claude asks a question' })
const choice = (page: Page, name: string) => card(page).getByRole('button', { name })
const answerButton = (page: Page) => choice(page, 'Answer')

const library = {
  question: 'Which library?',
  header: 'Library',
  multiSelect: false,
  options: [
    { label: 'date-fns', description: 'Small functions' },
    { label: 'Luxon', description: 'One large class' }
  ]
}
const targets = {
  question: 'Which targets?',
  header: 'Targets',
  multiSelect: true,
  options: [
    { label: 'Mac', description: '' },
    { label: 'Linux', description: '' },
    { label: 'Windows', description: '' }
  ]
}

test.beforeEach(({ anvil, page, claude }) => startConversation(anvil, page, claude, '/'))

test('one question gets its answer with one click, and the answer stays in the chat', async ({ page, claude }) => {
  claude.askToRun('q', 'AskUserQuestion', { questions: [library] })
  await expect(card(page)).toContainText('Which library?')
  await expect(choice(page, 'date-fns')).toContainText('Small functions')
  await choice(page, 'Luxon').dblclick()
  const answers = { 'Which library?': 'Luxon' }
  await expect.poll(() => claude.answers).toEqual([{ id: 'q', behavior: 'allow', answers }])
  await expect(card(page)).toHaveCount(0)
  claude.completeAction('q', 'The user answered.', { questions: [library], answers })
  await expect(page.locator('.action-summary')).toHaveText('Which library? Luxon')
})

test('more questions and more choices go together, in the order of the choices', async ({ page, claude }) => {
  claude.askToRun('q', 'AskUserQuestion', { questions: [library, targets] })
  await expect(answerButton(page)).toBeDisabled()
  await choice(page, 'date-fns').click()
  await choice(page, 'Luxon').click()
  await expect(choice(page, 'date-fns')).toHaveAttribute('aria-pressed', 'false')
  await expect(answerButton(page)).toBeDisabled()
  for (const name of ['Windows', 'Linux', 'Mac', 'Linux']) await choice(page, name).click()
  await card(page).getByLabel('Other answer: Which targets?').fill(' Web ')
  await answerButton(page).click()
  await expect.poll(() => claude.answers.at(-1)?.answers).toEqual({
    'Which library?': 'Luxon',
    'Which targets?': 'Mac, Windows, Web'
  })
})

test('the user can write a different answer in place of a choice', async ({ page, claude }) => {
  claude.askToRun('q', 'AskUserQuestion', { questions: [library] })
  const other = card(page).getByLabel('Other answer: Which library?')
  await other.press('Enter')
  await other.fill('Temporal')
  await other.press('Enter')
  await expect.poll(() => claude.answers.map(({ answers }) => answers)).toEqual([{ 'Which library?': 'Temporal' }])
})

test('Skip tells Claude that there is no answer', async ({ page, claude }) => {
  claude.askToRun('q', 'AskUserQuestion', { questions: [library] })
  await choice(page, 'Skip').click()
  await expect.poll(() => claude.answers).toEqual([
    { id: 'q', behavior: 'allow', answers: { 'Which library?': '[No preference]' } }
  ])
})

test('an open question makes the session wait for the user, and closes with Stop', async ({ page, claude }) => {
  claude.askToRun('q', 'AskUserQuestion', { questions: [library] })
  await expect(card(page)).toBeVisible()
  expect(await page.evaluate(async () => (await window.anvil.getState()).sessions[0].state)).toBe('needs')
  claude.withdrawApproval('q')
  await expect(card(page)).toHaveCount(0)
})
