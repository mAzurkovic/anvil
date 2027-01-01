import type { Page } from '@playwright/test'
import { expect, modeControl, selectFolder, selectModel, sendPrompt, startConversation, test } from './anvil'

const card = (page: Page, name: string | RegExp = /asks a question$/) => page.getByRole('form', { name })
const button = (page: Page, name: string) => card(page).getByRole('button', { name, exact: true })
const choice = (page: Page, name: string) => card(page).locator('.choice', { hasText: name })
const counter = (page: Page) => card(page).locator('.question-count')
const inboxNeed = (page: Page) => page.locator('.inbox-need')
const message = (page: Page) => page.getByRole('textbox', { name: 'Message' }).filter({ visible: true })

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

const style = {
  question: 'Which style?',
  header: 'Style',
  multiSelect: false,
  options: [
    { label: 'Strict', description: 'Fail on warnings' },
    { label: 'Relaxed', description: 'Allow warnings' }
  ]
}

test.describe('Claude Code questions', () => {
  test.beforeEach(({ anvil, page, claude, folder }) => startConversation(anvil, page, claude, folder))

  test('single-question box hides pagination controls and submits single-choice in one click', async ({
    page, claude
  }) => {
    claude.askToRun('q', 'AskUserQuestion', { questions: [library] })
    await expect(card(page, 'Claude asks a question')).toContainText('Which library?')
    await expect(counter(page)).toHaveCount(0)
    await expect(button(page, 'Back')).toHaveCount(0)
    await expect(button(page, 'Next')).toHaveCount(0)
    await expect(choice(page, 'date-fns')).toContainText('Small functions')
    await expect(inboxNeed(page)).toHaveText(['Which library?'])

    await choice(page, 'Luxon').dblclick()
    const answers = { 'Which library?': 'Luxon' }
    await expect.poll(() => claude.answers).toEqual([{ id: 'q', behavior: 'allow', answers }])
    await expect(card(page)).toHaveCount(0)
    claude.completeAction('q', 'The user answered.', { questions: [library], answers })
    await expect(page.locator('.action-summary')).toHaveText('Which library? Luxon')
  })

  test('single-question multi-select toggles choices and submits on Answer', async ({ page, claude }) => {
    claude.askToRun('q', 'AskUserQuestion', { questions: [targets] })
    await expect(counter(page)).toHaveCount(0)
    await expect(button(page, 'Answer')).toBeDisabled()
    await choice(page, 'Windows').click()
    await choice(page, 'Mac').click()
    expect(claude.answers).toEqual([])
    await expect(button(page, 'Answer')).toBeEnabled()
    await button(page, 'Answer').click()
    await expect.poll(() => claude.answers).toEqual([
      { id: 'q', behavior: 'allow', answers: { 'Which targets?': 'Mac, Windows' } }
    ])
  })

  test('write-in answer submits with Enter and Skip sends no preference on single question', async ({
    page, claude
  }) => {
    claude.askToRun('q1', 'AskUserQuestion', { questions: [library] })
    const other = card(page).getByLabel('Other answer: Which library?')
    await other.press('Enter')
    expect(claude.answers).toEqual([])
    await other.fill('Temporal')
    await other.press('Enter')
    await expect.poll(() => claude.answers.map(({ answers }) => answers)).toEqual([
      { 'Which library?': 'Temporal' }
    ])

    claude.askToRun('q2', 'AskUserQuestion', { questions: [library] })
    await button(page, 'Skip').click()
    await expect.poll(() => claude.answers.at(-1)).toEqual({
      id: 'q2',
      behavior: 'allow',
      answers: { 'Which library?': '[No preference]' }
    })
  })

  test('multi-question box paginates 1/N, auto-advances single-choice, preserves state, and submits all', async ({
    page, claude
  }) => {
    claude.askToRun('q', 'AskUserQuestion', { questions: [library, targets, style] })
    await expect(counter(page)).toHaveText('1/3')
    await expect(card(page)).toContainText('Which library?')
    await expect(card(page)).not.toContainText('Which targets?')
    await expect(button(page, 'Back')).toBeDisabled()
    await expect(button(page, 'Next')).toBeEnabled()
    await expect(button(page, 'Answer')).toBeDisabled()

    await choice(page, 'date-fns').click()
    await expect(counter(page)).toHaveText('2/3')
    await expect(card(page)).toContainText('Which targets?')

    await button(page, 'Back').click()
    await expect(counter(page)).toHaveText('1/3')
    await expect(choice(page, 'date-fns')).toHaveAttribute('aria-pressed', 'true')

    await card(page).getByLabel('Other answer: Which library?').fill('Day.js')
    await expect(choice(page, 'date-fns')).toHaveAttribute('aria-pressed', 'false')
    await choice(page, 'Luxon').click()
    await expect(counter(page)).toHaveText('2/3')

    await button(page, 'Back').click()
    await expect(card(page).getByLabel('Other answer: Which library?')).toHaveValue('')
    await expect(choice(page, 'Luxon')).toHaveAttribute('aria-pressed', 'true')
    await button(page, 'Next').click()

    for (const name of ['Windows', 'Linux', 'Mac', 'Linux']) await choice(page, name).click()
    await expect(counter(page)).toHaveText('2/3')
    const otherTargets = card(page).getByLabel('Other answer: Which targets?')
    await otherTargets.fill(' Web ')
    await otherTargets.press('Enter')

    await expect(counter(page)).toHaveText('3/3')
    await expect(button(page, 'Next')).toBeDisabled()
    await expect(button(page, 'Answer')).toBeDisabled()
    await choice(page, 'Strict').click()
    await expect(counter(page)).toHaveText('3/3')
    await expect(choice(page, 'Strict')).toHaveAttribute('aria-pressed', 'true')
    expect(claude.answers).toEqual([])
    await expect(button(page, 'Answer')).toBeEnabled()

    await button(page, 'Answer').click()
    await expect.poll(() => claude.answers).toEqual([
      {
        id: 'q',
        behavior: 'allow',
        answers: {
          'Which library?': 'Luxon',
          'Which targets?': 'Mac, Windows, Web',
          'Which style?': 'Strict'
        }
      }
    ])
  })

  test('Skip on multi-question marks no preference, jumps to unanswered on last, and submits when all complete', async ({
    page, claude
  }) => {
    claude.askToRun('q', 'AskUserQuestion', { questions: [library, style] })
    await button(page, 'Next').click()
    await expect(counter(page)).toHaveText('2/2')

    await button(page, 'Skip').click()
    await expect(counter(page)).toHaveText('1/2')
    await button(page, 'Next').click()
    await expect(button(page, 'Skip')).toHaveAttribute('aria-pressed', 'true')
    await expect(card(page)).toContainText('Skipped')

    await button(page, 'Back').click()
    await choice(page, 'date-fns').click()
    await expect(counter(page)).toHaveText('2/2')
    await expect(button(page, 'Answer')).toBeEnabled()

    await button(page, 'Back').click()
    await button(page, 'Skip').click()
    await expect(counter(page)).toHaveText('2/2')
    await button(page, 'Back').click()
    await expect(choice(page, 'date-fns')).toHaveAttribute('aria-pressed', 'false')
    await expect(button(page, 'Skip')).toHaveAttribute('aria-pressed', 'true')

    await choice(page, 'Luxon').click()
    await expect(counter(page)).toHaveText('2/2')
    await button(page, 'Skip').click()
    await expect.poll(() => claude.answers).toEqual([
      {
        id: 'q',
        behavior: 'allow',
        answers: {
          'Which library?': 'Luxon',
          'Which style?': '[No preference]'
        }
      }
    ])
  })

  test('combines simultaneous question requests, keeps approvals separate, handles arrival and cancel', async ({
    page, claude
  }) => {
    claude.askToRun('cmd', 'Bash', { command: 'ls' })
    claude.askToRun('q1', 'AskUserQuestion', { questions: [library] })
    claude.askToRun('q2', 'AskUserQuestion', { questions: [style] })

    await expect(page.getByRole('region', { name: 'Run this command?' })).toBeVisible()
    await expect(card(page)).toHaveCount(1)
    await expect(counter(page)).toHaveText('1/2')
    await expect(card(page)).toContainText('Which library?')

    await choice(page, 'date-fns').click()
    await expect(counter(page)).toHaveText('2/2')

    claude.askToRun('q3', 'AskUserQuestion', { questions: [targets] })
    await expect(counter(page)).toHaveText('2/3')
    await expect(card(page)).toContainText('Which style?')

    await button(page, 'Next').click()
    await expect(counter(page)).toHaveText('3/3')
    claude.withdrawApproval('q3')
    await expect(counter(page)).toHaveText('2/2')
    await expect(card(page)).toContainText('Which style?')

    await button(page, 'Back').click()
    await expect(choice(page, 'date-fns')).toHaveAttribute('aria-pressed', 'true')
    await button(page, 'Next').click()
    await choice(page, 'Relaxed').click()
    await button(page, 'Answer').click()

    await expect.poll(() => claude.answers).toEqual([
      { id: 'q3', behavior: 'deny', message: 'The request closed before the user answered.', answers: undefined },
      { id: 'q1', behavior: 'allow', message: undefined, answers: { 'Which library?': 'date-fns' } },
      { id: 'q2', behavior: 'allow', message: undefined, answers: { 'Which style?': 'Relaxed' } }
    ])
    await expect(page.getByRole('region', { name: 'Run this command?' })).toBeVisible()
  })

  test('keeps preserved choice and skip visible when a second request cancels and one question remains', async ({
    page, claude
  }) => {
    claude.askToRun('q1', 'AskUserQuestion', { questions: [library] })
    claude.askToRun('q2', 'AskUserQuestion', { questions: [style] })
    await choice(page, 'date-fns').click()
    await expect(counter(page)).toHaveText('2/2')

    claude.withdrawApproval('q2')
    await expect(counter(page)).toHaveCount(0)
    await expect(choice(page, 'date-fns')).toHaveAttribute('aria-pressed', 'true')
    await expect(choice(page, 'Luxon')).toHaveAttribute('aria-pressed', 'false')
    await expect(button(page, 'Answer')).toBeEnabled()
    await button(page, 'Answer').click()
    await expect.poll(() => claude.answers.filter(({ behavior }) => behavior === 'allow')).toEqual([
      { id: 'q1', behavior: 'allow', message: undefined, answers: { 'Which library?': 'date-fns' } }
    ])

    claude.askToRun('q3', 'AskUserQuestion', { questions: [library] })
    claude.askToRun('q4', 'AskUserQuestion', { questions: [style] })
    await button(page, 'Skip').click()
    await expect(counter(page)).toHaveText('2/2')

    claude.withdrawApproval('q4')
    await expect(counter(page)).toHaveCount(0)
    await expect(card(page)).toContainText('Skipped')
    await expect(button(page, 'Skip')).toHaveClass(/skipped/)
    await expect(button(page, 'Skip')).toHaveAttribute('aria-pressed', 'true')
    await expect(button(page, 'Answer')).toBeEnabled()
    await button(page, 'Answer').click()
    await expect.poll(() => claude.answers.filter(({ behavior }) => behavior === 'allow').at(-1)).toEqual({
      id: 'q3',
      behavior: 'allow',
      message: undefined,
      answers: { 'Which library?': '[No preference]' }
    })
  })
})

test.describe('Codex questions', () => {
  test.use({ codexInstalled: true })

  test.beforeEach(async ({ anvil, page, codex, folder }) => {
    await selectFolder(anvil, page, folder)
    await selectModel(page, 'GPT-6.1 Sol', 'ChatGPT')
    await sendPrompt(page, codex, 'Hello')
  })

  test('enables blocking questions, supports choices-only, text-only, secret input, Skip, and Inbox', async ({
    page, codex
  }) => {
    expect(codex.sent('thread/start')).toEqual([
      { cwd: expect.any(String), config: { 'tools.experimental_request_user_input.enabled': true } }
    ])

    const reqId = codex.request('item/tool/requestUserInput', {
      itemId: 'ask-1',
      isBlocking: true,
      questions: [
        {
          id: 'env',
          header: 'Env',
          question: 'Which environment?',
          isOther: false,
          isSecret: false,
          options: [
            { label: 'Staging', description: 'Shared preview' },
            { label: 'Production', description: 'Live traffic' }
          ]
        },
        {
          id: 'token',
          header: 'Token',
          question: 'API token?',
          isOther: true,
          isSecret: true,
          options: null
        },
        {
          id: 'region',
          header: 'Region',
          question: 'Which region?',
          isOther: true,
          isSecret: false,
          options: [{ label: 'US', description: '' }]
        }
      ]
    })

    await expect(card(page, 'ChatGPT asks a question')).toContainText('Which environment?')
    await expect(counter(page)).toHaveText('1/3')
    await expect(card(page).locator('input')).toHaveCount(0)
    await expect(inboxNeed(page)).toHaveText(['Which environment?'])

    await choice(page, 'Staging').click()
    await expect(counter(page)).toHaveText('2/3')
    await expect(card(page).locator('.choice')).toHaveCount(0)
    const secretInput = card(page).getByLabel('API token?')
    await expect(secretInput).toHaveAttribute('type', 'password')
    await secretInput.fill('s3cr3t')
    await secretInput.press('Enter')

    await expect(counter(page)).toHaveText('3/3')
    await button(page, 'Skip').click()

    await expect.poll(() => codex.answers).toEqual([
      {
        id: reqId,
        result: {
          answers: {
            env: { answers: ['Staging'] },
            token: { answers: ['s3cr3t'] },
            region: { answers: ['[No preference]'] }
          }
        }
      }
    ])
    await expect(card(page)).toHaveCount(0)
  })

  test('closes Codex blocking questions when resolved or when turn ends', async ({ page, codex }) => {
    const reqId = codex.request('item/tool/requestUserInput', {
      itemId: 'ask-2',
      isBlocking: true,
      questions: [
        { id: 'q1', header: 'Q1', question: 'Continue?', isOther: false, isSecret: false, options: [{ label: 'Yes', description: '' }] }
      ]
    })
    await expect(card(page)).toBeVisible()
    codex.notify('serverRequest/resolved', { requestId: reqId })
    await expect(card(page)).toHaveCount(0)
    expect(codex.answers).toEqual([])

    codex.request('item/tool/requestUserInput', {
      itemId: 'ask-3',
      isBlocking: true,
      questions: [
        { id: 'q2', header: 'Q2', question: 'Still waiting?', isOther: false, isSecret: false, options: [{ label: 'Yes', description: '' }] }
      ]
    })
    await expect(card(page)).toContainText('Still waiting?')
    codex.end()
    await expect(card(page)).toHaveCount(0)
    expect(codex.answers).toEqual([])
  })

  test('opens Codex end-of-turn suggested questions without bullet lists and sends answers as a reply', async ({
    page, codex
  }) => {
    codex.completeItem({
      type: 'agentMessage',
      id: 'm1',
      text: 'I can proceed either way.',
      questions: [
        { title: 'Which library?', options: ['date-fns', 'Luxon'] },
        { title: 'Add tests?', options: ['Yes', 'No'] }
      ]
    })
    codex.end()

    await expect(page.locator('.answer')).toHaveText(['I can proceed either way.'])
    await expect(page.locator('.answer')).not.toContainText('date-fns')
    await expect(card(page, 'ChatGPT asks a question')).toContainText('Which library?')
    await expect(counter(page)).toHaveText('1/2')
    await expect(page.locator('.inbox-row')).toHaveCount(0)

    await choice(page, 'Luxon').click()
    await choice(page, 'Yes').click()
    await button(page, 'Answer').click()

    await expect(card(page)).toHaveCount(0)
    await expect.poll(() => codex.prompts.at(-1)).toBe('Which library?\nLuxon\n\nAdd tests?\nYes')
  })

  test('skipping all Codex end-of-turn questions closes without replying, and prompt box stays usable', async ({
    page, codex
  }) => {
    codex.completeItem({
      type: 'agentMessage',
      id: 'm2',
      text: 'Ready.',
      questions: [{ title: 'Next step?', options: ['Deploy', 'Audit'] }]
    })
    codex.end()
    await expect(card(page)).toBeVisible()
    await button(page, 'Skip').click()
    await expect(card(page)).toHaveCount(0)
    expect(codex.prompts).toEqual(['Hello'])

    await sendPrompt(page, codex, 'More')
    codex.completeItem({
      type: 'agentMessage',
      id: 'm3',
      text: 'Pick one.',
      questions: [{ title: 'Which option?', options: ['A', 'B'] }]
    })
    codex.end()
    await expect(card(page)).toBeVisible()

    await message(page).fill('Do something else')
    await message(page).press('Enter')
    await expect.poll(() => codex.prompts.at(-1)).toBe('Do something else')
    await expect(card(page)).toHaveCount(0)
  })
})

test.describe('Antigravity questions', () => {
  test.use({ antigravityInstalled: true })

  test.beforeEach(async ({ anvil, page, antigravity, folder }) => {
    await selectFolder(anvil, page, folder)
    await selectModel(page, 'Gemini Neon', 'Antigravity')
    await sendPrompt(page, antigravity, 'Hello')
  })

  test('declares form support, opens structured questions in 1/N box, delivers answers and Inbox state', async ({
    page, antigravity
  }) => {
    expect(antigravity.sent('initialize')).toContainEqual(
      expect.objectContaining({ clientCapabilities: { elicitation: { form: {} } } })
    )

    const reqId = antigravity.requestElicitation({
      toolCallId: 'ask-tool-1',
      message: 'The agent has 2 questions.',
      requestedSchema: {
        type: 'object',
        properties: {
          q1: {
            type: 'string',
            title: 'Which library?',
            oneOf: [
              { const: 'date_fns', title: 'date-fns', description: 'Small functions' },
              { const: 'luxon', title: 'Luxon', description: 'One large class' }
            ]
          },
          q1_other: {
            type: 'string',
            title: 'Other',
            description: 'Optional free-form answer to: Which library?'
          },
          q2: {
            type: 'array',
            title: 'Which targets?',
            items: {
              type: 'string',
              anyOf: [
                { const: 'mac', title: 'Mac' },
                { const: 'linux', title: 'Linux' }
              ]
            }
          },
          q2_other: {
            type: 'string',
            title: 'Other'
          }
        }
      }
    })

    await expect(card(page, 'Antigravity asks a question')).toContainText('Which library?')
    await expect(counter(page)).toHaveText('1/2')
    await expect(inboxNeed(page)).toHaveText(['Which library?'])

    await choice(page, 'Luxon').click()
    await expect(counter(page)).toHaveText('2/2')
    await choice(page, 'Mac').click()
    await card(page).getByLabel('Other answer: Which targets?').fill('BSD')
    await button(page, 'Answer').click()

    await expect.poll(() => antigravity.answers).toEqual([
      {
        id: reqId,
        result: {
          action: 'accept',
          content: {
            q1: 'luxon',
            q2: ['mac'],
            q2_other: 'BSD'
          }
        }
      }
    ])
    await expect(card(page)).toHaveCount(0)
  })

  test('declines when all Antigravity questions are skipped and leaves partial skips blank', async ({
    page, antigravity
  }) => {
    const firstId = antigravity.requestElicitation({
      requestedSchema: {
        type: 'object',
        properties: {
          q1: {
            type: 'string',
            title: 'First?',
            oneOf: [{ const: 'a', title: 'A' }]
          },
          q2: {
            type: 'string',
            title: 'Second?'
          }
        }
      }
    })

    await expect(counter(page)).toHaveText('1/2')
    await expect(card(page).locator('input')).toHaveCount(0)
    await button(page, 'Skip').click()
    await expect(counter(page)).toHaveText('2/2')
    await button(page, 'Skip').click()

    await expect.poll(() => antigravity.answers).toEqual([
      { id: firstId, result: { action: 'decline' } }
    ])

    const secondId = antigravity.requestElicitation({
      requestedSchema: {
        type: 'object',
        properties: {
          q1: {
            type: 'string',
            title: 'Pick one?',
            oneOf: [{ const: 'opt1', title: 'Option 1' }]
          },
          q2: {
            type: 'string',
            title: 'Notes?'
          }
        }
      }
    })

    await choice(page, 'Option 1').click()
    await button(page, 'Skip').click()

    await expect.poll(() => antigravity.answers[1]).toEqual({
      id: secondId,
      result: { action: 'accept', content: { q1: 'opt1' } }
    })
  })

  test('closes waiting Antigravity questions on Stop and sends cancel', async ({ page, antigravity }) => {
    const reqId = antigravity.requestElicitation({
      requestedSchema: {
        type: 'object',
        properties: {
          q1: { type: 'string', title: 'Waiting?' }
        }
      }
    })

    await expect(card(page)).toBeVisible()
    await page.getByRole('button', { name: 'Stop' }).click()
    await expect(card(page)).toHaveCount(0)
    await expect.poll(() => antigravity.answers).toEqual([
      { id: reqId, result: { action: 'cancel' } }
    ])
  })

  test('closes waiting Antigravity questions on server cancellation with no reply', async ({
    page, antigravity
  }) => {
    const reqId = antigravity.requestElicitation({
      requestedSchema: {
        type: 'object',
        properties: {
          q1: { type: 'string', title: 'Cancelled by server?' }
        }
      }
    })

    await expect(card(page)).toContainText('Cancelled by server?')
    antigravity.cancelRequest(reqId)
    await expect(card(page)).toHaveCount(0)
    expect(antigravity.answers).toEqual([])
  })

  test('handles boolean choices and refuses unsupported Antigravity schema types', async ({
    page, antigravity
  }) => {
    const numId = antigravity.requestElicitation({
      requestedSchema: {
        type: 'object',
        properties: { count: { type: 'number', title: 'How many?' } }
      }
    })
    const intId = antigravity.requestElicitation({
      requestedSchema: {
        type: 'object',
        properties: { retries: { type: 'integer', title: 'Retries?' } }
      }
    })
    const arrId = antigravity.requestElicitation({
      requestedSchema: {
        type: 'object',
        properties: { tags: { type: 'array', title: 'Tags?' } }
      }
    })

    await expect.poll(() => antigravity.answers).toEqual([
      { id: numId, error: { code: -32601, message: 'Anvil does not support this elicitation.' } },
      { id: intId, error: { code: -32601, message: 'Anvil does not support this elicitation.' } },
      { id: arrId, error: { code: -32601, message: 'Anvil does not support this elicitation.' } }
    ])
    await expect(card(page)).toHaveCount(0)

    const boolId = antigravity.requestElicitation({
      requestedSchema: {
        type: 'object',
        properties: {
          confirm: { type: 'boolean', title: 'Continue?' },
          dryRun: { type: 'boolean', title: 'Dry run?' }
        }
      }
    })

    await expect(counter(page)).toHaveText('1/2')
    await expect(card(page).locator('input')).toHaveCount(0)
    await choice(page, 'Yes').click()
    await expect(counter(page)).toHaveText('2/2')
    await choice(page, 'No').click()
    await button(page, 'Answer').click()

    await expect.poll(() => antigravity.answers[3]).toEqual({
      id: boolId,
      result: { action: 'accept', content: { confirm: true, dryRun: false } }
    })
  })

  test('refuses URL elicitation and supports enumNames write-in and secret text fields', async ({
    page, antigravity
  }) => {
    const urlId = antigravity.requestElicitation({
      mode: 'url',
      url: 'https://example.com/auth',
      message: 'Sign in'
    })
    await expect.poll(() => antigravity.answers).toEqual([
      { id: urlId, error: { code: -32601, message: 'Anvil does not support this elicitation.' } }
    ])

    const formId = antigravity.requestElicitation({
      requestedSchema: {
        type: 'object',
        properties: {
          mode: {
            type: 'string',
            title: 'Which mode?',
            enum: ['fast', 'safe'],
            enumNames: ['Fast mode', 'Safe mode']
          },
          mode_other: {
            type: 'string',
            title: 'Other'
          },
          apiKey: {
            type: 'string',
            title: 'API key?',
            format: 'password'
          }
        }
      }
    })

    await expect(counter(page)).toHaveText('1/2')
    await expect(choice(page, 'Fast mode')).toBeVisible()
    await expect(choice(page, 'Safe mode')).toBeVisible()
    const other = card(page).getByLabel('Other answer: Which mode?')
    await other.fill('Balanced')
    await other.press('Enter')

    await expect(counter(page)).toHaveText('2/2')
    const secret = card(page).getByLabel('API key?')
    await expect(secret).toHaveAttribute('type', 'password')
    await secret.fill('top-secret')
    await secret.press('Enter')

    await expect.poll(() => antigravity.answers[1]).toEqual({
      id: formId,
      result: {
        action: 'accept',
        content: {
          mode_other: 'Balanced',
          apiKey: 'top-secret'
        }
      }
    })
  })

  test('switching to Turbo approves pending permissions without closing waiting questions', async ({
    page, antigravity
  }) => {
    const permId = antigravity.requestPermission({
      toolCallId: 'cmd-turbo',
      kind: 'execute',
      rawInput: { command: 'echo hi' }
    })
    const reqId = antigravity.requestElicitation({
      requestedSchema: {
        type: 'object',
        properties: { q1: { type: 'string', title: 'Keep waiting?' } }
      }
    })

    await expect(page.getByRole('region', { name: 'Run this command?' })).toBeVisible()
    await expect(card(page)).toContainText('Keep waiting?')

    await modeControl(page).selectOption('Turbo')
    await expect.poll(() => antigravity.answers).toEqual([
      { id: permId, result: { outcome: { outcome: 'selected', optionId: 'allow_once' } } }
    ])
    await expect(page.getByRole('region', { name: 'Run this command?' })).toHaveCount(0)
    await expect(card(page)).toContainText('Keep waiting?')

    const input = card(page).getByLabel('Keep waiting?')
    await input.fill('Yes')
    await input.press('Enter')
    await expect.poll(() => antigravity.answers[1]).toEqual({
      id: reqId,
      result: { action: 'accept', content: { q1: 'Yes' } }
    })
  })
})
