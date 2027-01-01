import type { Page } from '@playwright/test'
import { expect, sendPrompt, startConversation, test } from './anvil'

const message = (page: Page) => page.getByRole('textbox', { name: 'Message' }).filter({ visible: true })
const parts = (page: Page) => page.locator('.parts').filter({ visible: true })
const promptRow = (page: Page) => page.locator('.prompt-row').filter({ visible: true })
const actionButton = (page: Page) => page.locator('.prompt-row > button').filter({ visible: true })
const suggestionKey = (page: Page) => page.locator('.suggestion-key').filter({ visible: true })
const codeBox = (page: Page) => page.getByLabel('Code', { exact: true })

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)

async function singleLineHeight(page: Page) {
  return message(page).evaluate((el) => parseFloat(getComputedStyle(el).lineHeight))
}

async function pastePicture(page: Page) {
  await message(page).evaluate((target, base64) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
    const transfer = new DataTransfer()
    transfer.items.add(new File([bytes], 'image.png'))
    target.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }))
  }, png.toString('base64'))
}

test('empty prompt box starts at one line with Send on the right on new and active screens', async ({
  anvil, page, claude, folder
}) => {
  const checkEmptyRow = async () => {
    const lineHeight = await singleLineHeight(page)
    const textBox = (await parts(page).boundingBox())!
    const buttonBox = (await actionButton(page).boundingBox())!
    expect(textBox.height).toBeLessThanOrEqual(lineHeight + 3)
    expect(buttonBox.x).toBeGreaterThan(textBox.x + textBox.width)
    expect(Math.abs(buttonBox.y + buttonBox.height / 2 - (textBox.y + textBox.height / 2))).toBeLessThan(6)
  }

  await checkEmptyRow()
  await startConversation(anvil, page, claude, folder)
  claude.answer('Hi')
  await expect(actionButton(page)).toHaveAccessibleName('Send')
  await checkEmptyRow()
})

test('grows with lines, stops at 12 lines or 40% of window height, scrolls, and resets on clear or send', async ({
  anvil, page, claude, folder
}) => {
  await startConversation(anvil, page, claude, folder)
  claude.answer('Hi')

  const lineHeight = await singleLineHeight(page)
  const emptyHeight = (await parts(page).boundingBox())!.height
  expect(emptyHeight).toBeLessThanOrEqual(lineHeight + 3)

  await message(page).fill('line 1\nline 2\nline 3\nline 4')
  const fourLineText = (await parts(page).boundingBox())!
  const fourLineButton = (await actionButton(page).boundingBox())!
  expect(fourLineText.height).toBeGreaterThan(emptyHeight * 3)
  expect(fourLineButton.x).toBeGreaterThan(fourLineText.x + fourLineText.width)
  expect(fourLineButton.y + fourLineButton.height).toBeGreaterThanOrEqual(fourLineText.y + fourLineText.height)

  await message(page).fill(Array.from({ length: 24 }, (_, i) => `line ${i + 1}`).join('\n'))
  const viewportHeight = await page.evaluate(() => window.innerHeight)
  const maxAllowed = Math.min(lineHeight * 12, viewportHeight * 0.4)
  const metrics = await parts(page).evaluate((el) => ({
    clientHeight: el.clientHeight,
    scrollHeight: el.scrollHeight
  }))
  expect(metrics.clientHeight).toBeLessThanOrEqual(maxAllowed + 2)
  expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight)

  await message(page).fill('')
  expect((await parts(page).boundingBox())!.height).toBeLessThanOrEqual(emptyHeight + 1)

  await message(page).fill('one\ntwo\nthree')
  expect((await parts(page).boundingBox())!.height).toBeGreaterThan(emptyHeight * 2)
  await message(page).press('Enter')
  await expect(message(page)).toHaveValue('')
  expect((await parts(page).boundingBox())!.height).toBeLessThanOrEqual(emptyHeight + 1)

  await page.setViewportSize({ width: 900, height: 420 })
  await message(page).fill(Array.from({ length: 24 }, (_, i) => `line ${i + 1}`).join('\n'))
  const shortMetrics = await parts(page).evaluate((el) => ({
    clientHeight: el.clientHeight,
    scrollHeight: el.scrollHeight
  }))
  expect(shortMetrics.clientHeight).toBeLessThanOrEqual(420 * 0.4 + 2)
  expect(shortMetrics.scrollHeight).toBeGreaterThan(shortMetrics.clientHeight)
})

test('Stop fits in the same right-side spot as Send without changing row height', async ({
  anvil, page, claude, folder
}) => {
  await startConversation(anvil, page, claude, folder)
  await expect(actionButton(page)).toHaveAccessibleName('Stop')
  const stopRow = (await promptRow(page).boundingBox())!
  const stopBox = (await actionButton(page).boundingBox())!
  const promptBox = (await page.locator('.prompt-box').filter({ visible: true }).boundingBox())!
  expect(stopBox.y).toBeGreaterThanOrEqual(promptBox.y)
  expect(stopBox.y + stopBox.height).toBeLessThanOrEqual(promptBox.y + promptBox.height)

  claude.answer('Done')
  await expect(actionButton(page)).toHaveAccessibleName('Send')
  const sendRow = (await promptRow(page).boundingBox())!
  const sendBox = (await actionButton(page).boundingBox())!
  expect(sendBox).toEqual(stopBox)
  expect(sendRow.height).toBe(stopRow.height)
})

test('prompt suggestion and Tab stay left of Send without overlapping it', async ({
  anvil, page, claude, folder
}) => {
  await startConversation(anvil, page, claude, folder)
  claude.answer('Hi')
  claude.suggest('Run the full test suite and report any remaining failures in detail')
  await expect(suggestionKey(page)).toBeVisible()
  const keyBox = (await suggestionKey(page).boundingBox())!
  const sendBox = (await actionButton(page).boundingBox())!
  const textBox = (await parts(page).boundingBox())!
  expect(keyBox.x + keyBox.width).toBeLessThanOrEqual(sendBox.x)
  expect(keyBox.x).toBeGreaterThanOrEqual(textBox.x)
})

test('attached pictures sit above the text and Send row', async ({ anvil, page, claude, folder }) => {
  await startConversation(anvil, page, claude, folder)
  claude.answer('Hi')
  await pastePicture(page)
  const picture = page.locator('.prompt-box .picture img').filter({ visible: true })
  await expect(picture).toBeVisible()
  const picBox = (await picture.boundingBox())!
  const rowBox = (await promptRow(page).boundingBox())!
  expect(picBox.y + picBox.height).toBeLessThanOrEqual(rowBox.y + 1)
})

test('code blocks grow up to 40% of window height, scroll, and return to one line when cleared', async ({
  anvil, page, claude, folder
}) => {
  await startConversation(anvil, page, claude, folder)
  claude.answer('Hi')
  const emptyHeight = (await parts(page).boundingBox())!.height

  await message(page).pressSequentially('```ts')
  await page.keyboard.press('Enter')
  await expect(codeBox(page)).toBeFocused()
  await codeBox(page).fill(Array.from({ length: 40 }, (_, i) => `const x${i} = ${i}`).join('\n'))
  const viewportHeight = await page.evaluate(() => window.innerHeight)
  const metrics = await parts(page).evaluate((el) => ({
    clientHeight: el.clientHeight,
    scrollHeight: el.scrollHeight
  }))
  expect(metrics.clientHeight).toBeLessThanOrEqual(viewportHeight * 0.4 + 2)
  expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight)

  await codeBox(page).fill('')
  await codeBox(page).press('Backspace')
  await expect(codeBox(page)).toHaveCount(0)
  expect((await parts(page).boundingBox())!.height).toBeLessThanOrEqual(emptyHeight + 1)
  await sendPrompt(page, claude, 'Done')
})
