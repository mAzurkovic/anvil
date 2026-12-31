import type { ElectronApplication, Locator, Page } from '@playwright/test'
import {
  defaultModel,
  effortControl,
  expect,
  expectOptions,
  modelControl,
  modelMenu,
  moreMenu,
  moreModels,
  offeredModels,
  provider,
  selectDefaultModel,
  selectModel,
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

async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(defaultModel(page)).toBeFocused()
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

for (const [count, extra] of [[4, []], [6, ['GPT 5', 'GPT 6']]] as const) {
  test(`of ${count} ChatGPT models, ${extra.length} are under "More models"`, async ({ launch, codex }) => {
    offerCodexModels(codex, count)
    const page = await (await launch()).firstWindow()
    await modelControl(page).click()
    await provider(page, 'ChatGPT').click()
    await expect(buttons(modelMenu(page))).toHaveText(['GPT 1', 'GPT 2', 'GPT 3', 'GPT 4'])
    await expect(moreModels(page)).toHaveCount(extra.length ? 1 : 0)
    if (extra.length) {
      await moreModels(page).click()
      await expect(buttons(moreMenu(page))).toHaveText([...extra])
    }
  })
}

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

test.describe('after a selection from the other provider with the keyboard', () => {
  async function selectWithKeyboard(page: Page, control: Locator, from: string, name: string, extra = false) {
    await expect(control).toBeVisible()
    await control.focus()
    await page.keyboard.press('Enter')
    await provider(page, from).focus()
    await page.keyboard.press('Enter')
    if (extra) {
      await moreModels(page).focus()
      await page.keyboard.press('Enter')
      await expect(buttons(moreMenu(page)).first()).toBeFocused()
    }
    const menu = extra ? moreMenu(page) : modelMenu(page)
    await menu.getByRole('button', { name, exact: true }).focus()
    await page.keyboard.press('Enter')
    await expect(control).toHaveAccessibleName(new RegExp(name))
    await expect(page.locator(':popover-open')).toHaveCount(0)
    await expect(control).toBeFocused()
  }

  for (const [from, name, other, otherName] of [
    ['ChatGPT', 'GPT-6.1 Sol', 'Claude Code', 'Sonnet 5.6'],
    ['Claude Code', 'Opus 5.6', 'ChatGPT', 'GPT-6.1 Luna']
  ]) {
    test(`the focus is on the button of the menu in a session, to ${from}`, async ({ page }) => {
      await selectModel(page, otherName, other)
      await selectWithKeyboard(page, modelControl(page), from, name)
    })

    test(`the focus is on the button of the menu in Settings, to ${from}`, async ({ page }) => {
      await openSettings(page)
      await selectDefaultModel(page, otherName, other)
      await selectWithKeyboard(page, defaultModel(page), from, name)
    })
  }

  test('the focus is on the button of the menu for a model under "More models"', async ({ launch, codex }) => {
    offerCodexModels(codex, 6)
    const page = await (await launch()).firstWindow()
    await selectWithKeyboard(page, modelControl(page), 'ChatGPT', 'GPT 6', true)
    await selectWithKeyboard(page, modelControl(page), 'Claude Code', 'Opus 5.5', true)
  })
})

test('a screen reader gets the names and states of the menu', async ({ page }) => {
  await selectModel(page, 'Sonnet 5.6')
  await modelControl(page).click()
  await expect(page.locator('.model-menu:popover-open')).toMatchAriaSnapshot(`
    - group "Provider":
      - button "Claude Code" [pressed]
      - button "ChatGPT"
    - group "Model":
      - button "Default model"
      - button "Opus 5.6"
      - button "Sonnet 5.6" [pressed]
      - button "Haiku 5.5"
    - text: Effort
    - combobox "Effort"
    - button "More models"
  `)
  const browser = await page.context().newCDPSession(page)
  async function isOpen() {
    const { nodes } = await browser.send('Accessibility.getFullAXTree')
    const line = nodes.find(({ role, name }) => role?.value === 'button' && name?.value === 'More models')
    return line?.properties?.find(({ name }) => name === 'expanded')?.value.value
  }
  await expect.poll(isOpen).toBe(false)
  await moreModels(page).click()
  await expect.poll(isOpen).toBe(true)
})

test('Settings has the same menu without the effort', async ({ page }) => {
  await openSettings(page)
  await defaultModel(page).click()
  await expect(buttons(modelMenu(page))).toHaveText(['Default', 'Opus 5.6', 'Sonnet 5.6', 'Haiku 5.5'])
  await expect(modelMenu(page).getByRole('button', { pressed: true })).toHaveText('Default')
  await expect(page.locator('.model-menu:popover-open').getByRole('combobox')).toHaveCount(0)
  await moreModels(page).click()
  await moreMenu(page).getByRole('button', { name: 'Haiku 4.5' }).click()
  await expect(defaultModel(page)).toHaveAccessibleName('Model: Haiku 4.5')
  await expect(defaultModel(page)).toBeFocused()
  await selectDefaultModel(page, 'GPT-6.1 Luna', 'ChatGPT')
  await defaultModel(page).click()
  await page.keyboard.press('Escape')
  await expect(modelMenu(page)).toHaveCount(0)
  await expect(defaultModel(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expectOptions(page, 'GPT-6.1 Luna, Low effort', 'Default')
})

test('"More models" opens at the side of the first menu and does not cover it', async ({ page }) => {
  await modelControl(page).click()
  await moreModels(page).click()
  const first = (await page.locator('.model-menu:popover-open').boundingBox())!
  const second = (await moreMenu(page).boundingBox())!
  expect(second.x + second.width <= first.x || second.x >= first.x + first.width).toBe(true)
})

test.describe('in a small window', () => {
  const many = Array.from({ length: 12 }, (_, index) => older(`old-${index}`, `Old ${index}`))
  test.use({ models: [[...offeredModels, ...many], { option: true }] })

  async function resize(anvil: ElectronApplication, page: Page, width: number, height: number) {
    await anvil.evaluate(({ BrowserWindow }, [width, height]) => {
      BrowserWindow.getAllWindows()[0].setContentSize(width, height)
    }, [width, height])
    await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, height])
  }

  async function expectInside(page: Page, menu: Locator) {
    const { x, y, width, height } = (await menu.boundingBox())!
    const window = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
    expect(x).toBeGreaterThanOrEqual(0)
    expect(y).toBeGreaterThanOrEqual(0)
    expect(x + width).toBeLessThanOrEqual(window.width)
    expect(y + height).toBeLessThanOrEqual(window.height)
  }

  for (const [width, height] of [[1000, 420], [560, 400], [480, 240]]) {
    test(`both menus stay inside ${width} by ${height}, and each model is in reach`, async ({ anvil, page }) => {
      await expect(modelControl(page)).toBeVisible()
      await resize(anvil, page, width, height)
      await modelControl(page).click()
      await expectInside(page, page.locator('.model-menu:popover-open'))
      await moreModels(page).click()
      await expectInside(page, moreMenu(page))
      await moreMenu(page).getByRole('button', { name: 'Old 11' }).click()
      await expect(modelControl(page)).toHaveAccessibleName(/Old 11/)
      await page.keyboard.press('Meta+,')
      await defaultModel(page).click()
      await expectInside(page, page.locator('.model-menu:popover-open'))
      await moreModels(page).click()
      await expectInside(page, moreMenu(page))
    })
  }
})
