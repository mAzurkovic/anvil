import type { Locator } from '@playwright/test'
import {
  effortControl,
  expect,
  expectOptions,
  modelControl,
  modelMenu,
  moreMenu,
  moreModels,
  offeredModels,
  provider,
  startConversation,
  startedWith,
  test
} from './anvil'
import { codexModels, type FakeCodex } from './codex'

const older = (value: string, displayName: string) => ({
  ...offeredModels[1], value, resolvedModel: value, displayName, overflow: true
})
const markedModels = [...offeredModels, older('claude-opus-5-5', 'Opus 5.5'), older('claude-haiku-4-5', 'Haiku 4.5')]
const buttons = (menu: Locator) => menu.getByRole('button')

function offerCodexModels(codex: FakeCodex, count: number) {
  const data = Array.from({ length: count }, (_, index) => ({
    ...codexModels[0], model: `gpt-${index + 1}`, displayName: `GPT ${index + 1}`
  }))
  codex.replies['model/list'] = () => ({ data, nextCursor: null })
}

test.use({ models: [markedModels, { option: true }], codexInstalled: true })

test('"More models" has the models that Claude Code marks, and a selection closes both menus', async ({
  anvil, page, claude, folder
}) => {
  await modelControl(page).click()
  await expect(buttons(modelMenu(page))).toHaveText([
    'Default model', 'Opus 5.6', 'Sonnet 5.6', 'Haiku 5.5'
  ])
  await expect(moreModels(page)).not.toHaveAttribute('aria-current')
  await moreModels(page).click()
  await expect(buttons(moreMenu(page))).toHaveText(['Opus 5.5', 'Haiku 4.5'])
  await moreMenu(page).getByRole('button', { name: 'Opus 5.5' }).click()
  await expect(moreMenu(page)).toHaveCount(0)
  await expect(modelMenu(page)).toHaveCount(0)
  await expect(modelControl(page)).toBeFocused()
  await expectOptions(page, 'Opus 5.5, Default effort', 'Default')
  await startConversation(anvil, page, claude, folder)
  expect(startedWith(claude.starts[0].args)).toEqual(['claude-opus-5-5', undefined, undefined])
  claude.begin('claude-opus-5-5')
  await modelControl(page).click()
  await expect(page.getByRole('group', { name: 'Provider' })).toHaveCount(0)
  await expect(moreModels(page)).toHaveAttribute('aria-current', 'true')
  await moreModels(page).click()
  await expect(moreMenu(page).getByRole('button', { pressed: true })).toHaveText('Opus 5.5')
})

test('a click on a provider only shows its models', async ({ page }) => {
  const icon = page.locator('.tab').getByRole('img')
  await modelControl(page).click()
  await expect(effortControl(page)).toBeVisible()
  await provider(page, 'ChatGPT').click()
  await expect(buttons(modelMenu(page))).toHaveText(['GPT-6.1 Sol', 'GPT-6.1 Luna'])
  await expect(modelMenu(page).getByRole('button', { pressed: true })).toHaveCount(0)
  await expect(effortControl(page)).toHaveCount(0)
  await expect(icon).toHaveAccessibleName('Claude Code')
  await expectOptions(page, 'Default model, Default effort', 'Default')
  await page.keyboard.press('Escape')
  await modelControl(page).click()
  await expect(provider(page, 'Claude Code')).toHaveAttribute('aria-pressed', 'true')
  await provider(page, 'ChatGPT').click()
  await modelMenu(page).getByRole('button', { name: 'GPT-6.1 Luna' }).click()
  await expect(icon).toHaveAccessibleName('ChatGPT')
  await modelControl(page).click()
  await expect(provider(page, 'ChatGPT')).toHaveAttribute('aria-pressed', 'true')
  await expect(modelMenu(page).getByRole('button', { pressed: true })).toHaveText('GPT-6.1 Luna')
  await expect(effortControl(page)).toBeVisible()
})

test('the keyboard operates the providers and "More models"', async ({ launch, codex }) => {
  offerCodexModels(codex, 6)
  const page = await (await launch()).firstWindow()
  await expect(modelControl(page)).toBeVisible()
  await modelControl(page).focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await expect(provider(page, 'Claude Code')).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Space')
  await expect(provider(page, 'ChatGPT')).toBeFocused()
  await expect(buttons(modelMenu(page))).toHaveCount(4)
  for (let tab = 0; tab < 5; tab++) await page.keyboard.press('Tab')
  await expect(moreModels(page)).toBeFocused()
  for (const key of ['Enter', 'Space']) {
    await page.keyboard.press(key)
    await expect(buttons(moreMenu(page)).first()).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(moreMenu(page)).toHaveCount(0)
    await expect(moreModels(page)).toBeFocused()
  }
  await page.keyboard.press('Escape')
  await expect(modelMenu(page)).toHaveCount(0)
  await expect(modelControl(page)).toBeFocused()
  await page.keyboard.press('Enter')
  for (let tab = 0; tab < 2; tab++) await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  for (let tab = 0; tab < 5; tab++) await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(buttons(moreMenu(page)).first()).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(modelMenu(page)).toHaveCount(0)
  await expect(modelControl(page)).toHaveAccessibleName(/^Model and effort: GPT 6, /)
})
