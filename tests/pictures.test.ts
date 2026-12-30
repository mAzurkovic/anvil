import type { Page } from '@playwright/test'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  confirmClose,
  expect,
  quitForShutdown,
  selectFolder,
  sendPrompt,
  startConversation,
  startNext,
  test,
  type FakeClaude
} from './anvil'

const visible = (page: Page, selector: string) => page.locator(selector).filter({ visible: true })
const message = (page: Page) => page.getByRole('textbox', { name: 'Message' }).filter({ visible: true })
const unsent = (page: Page) => visible(page, '.prompt-box .picture img')
const sent = (page: Page) => visible(page, '.prompt .picture img')
const problem = (page: Page) => visible(page, '.picture-problems')
const send = (page: Page) => page.getByRole('button', { name: 'Send', exact: true })
const loadedCount = (page: Page) =>
  sent(page).evaluateAll((images) => images.filter((image) => (image as HTMLImageElement).naturalWidth).length)

const starts = {
  png: Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  ),
  jpeg: Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  gif: Buffer.from('GIF89a'),
  webp: Buffer.from('RIFF\0\0\0\0WEBP')
}
const { png } = starts

interface Added {
  name: string
  data: Buffer
  size?: number
}

const picture = (name = 'image.png', size?: number): Added => ({ name, data: png, size })
const contentOf = (type: keyof typeof starts) => ({
  type: 'image',
  source: { type: 'base64', media_type: `image/${type}`, data: starts[type].toString('base64') }
})

async function giveInTurn(page: Page, event: 'paste' | 'drop', batches: Added[][], text = '', selector = '.prompt-box textarea') {
  await visible(page, selector).evaluate((target, { event, batches, text }) => {
    for (const files of batches) {
      const transfer = new DataTransfer()
      for (const { name, data, size } of files) {
        const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0))
        const rest = new Uint8Array(Math.max(0, (size ?? 0) - bytes.length))
        transfer.items.add(new File([bytes, rest], name))
      }
      if (text) transfer.setData('text/plain', text)
      const options = { bubbles: true, cancelable: true }
      const handled = !target.dispatchEvent(
        event === 'paste'
          ? new ClipboardEvent(event, { ...options, clipboardData: transfer })
          : new DragEvent(event, { ...options, dataTransfer: transfer })
      )
      document.body.dataset.handled = String(handled)
    }
  }, {
    event,
    text,
    batches: batches.map((files) => files.map((file) => ({ ...file, data: file.data.toString('base64') })))
  })
}

const give = (page: Page, event: 'paste' | 'drop', files: Added[], text?: string, selector?: string) =>
  giveInTurn(page, event, [files], text, selector)

const wasHandled = (page: Page) => page.evaluate(() => document.body.dataset.handled === 'true')

async function lose(page: Page, claude: FakeClaude) {
  claude.failToContinue('No conversation found with session ID: conversation-1')
  await expect(page.getByRole('region', { name: 'Start a new conversation?' })).toBeVisible()
}

test('sends pasted and dropped pictures of each type with the text, and keeps them after a restart', async ({ anvil, page, claude, folder, launch }) => {
  await startConversation(anvil, page, claude, folder)
  await give(page, 'paste', [picture()])
  await expect(unsent(page)).toHaveCount(1)
  await give(page, 'drop', [
    { name: 'b.jpg', data: starts.jpeg },
    { name: 'c.gif', data: starts.gif },
    { name: 'wrong-name.png', data: starts.webp }
  ])
  await expect(unsent(page)).toHaveCount(4)
  await sendPrompt(page, claude, 'Why?')
  expect(claude.prompts.at(-1)!.text).toEqual([
    contentOf('png'), contentOf('jpeg'), contentOf('gif'), contentOf('webp'),
    { type: 'text', text: 'Why?' }
  ])
  await expect(unsent(page)).toHaveCount(0)
  await expect(sent(page)).toHaveCount(4)
  await expect.poll(() => loadedCount(page)).toBe(1)
  const [image, bubble] = [await sent(page).first().boundingBox(), await visible(page, '.prompt').last().boundingBox()]
  expect(image!.y + image!.height).toBeLessThan(bubble!.y + bubble!.height - 20)
  claude.answer('Because')
  await expect(visible(page, '.answer')).toHaveText('Because')
  await quitForShutdown(anvil)
  const after = await (await launch()).firstWindow()
  await expect(sent(after)).toHaveCount(4)
  await expect.poll(() => loadedCount(after)).toBe(1)
})

test('starts a session with only a picture, and needs a folder', async ({ anvil, page, claude, folder }) => {
  await give(page, 'paste', [picture()])
  await expect(unsent(page)).toHaveCount(1)
  await expect(send(page)).toBeDisabled()
  await selectFolder(anvil, page, folder)
  await send(page).click()
  await expect.poll(() => claude.prompts.map(({ text }) => text)).toEqual([[contentOf('png')]])
  await expect(page.locator('.tab-title')).toHaveText('Picture')
  await expect(sent(page)).toHaveCount(1)
})

test('changes Stop to Send for a picture, and removes a picture', async ({ anvil, page, claude, folder }) => {
  await startConversation(anvil, page, claude, folder)
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible()
  await give(page, 'paste', [picture(), { name: 'b.gif', data: starts.gif }])
  await expect(send(page)).toBeEnabled()
  await page.getByRole('button', { name: 'Remove picture 1' }).click()
  await expect(unsent(page)).toHaveCount(1)
  await expect(message(page)).toBeFocused()
  await sendPrompt(page, claude, 'Look')
  expect(claude.prompts.at(-1)!.text).toEqual([contentOf('gif'), { type: 'text', text: 'Look' }])
})

test('keeps unsent pictures with their session', async ({ anvil, page, claude, claudes, folder }) => {
  await startConversation(anvil, page, claude, folder)
  await give(page, 'paste', [picture()])
  await expect(unsent(page)).toHaveCount(1)
  await startNext(page, claudes, 'Second')
  await expect(unsent(page)).toHaveCount(0)
  await page.locator('.tab-title', { hasText: 'Hello' }).click()
  await expect(unsent(page)).toHaveCount(1)
})

test('pastes only the text when the clipboard also has a picture', async ({ page }) => {
  await give(page, 'paste', [picture()], 'cells')
  expect(await wasHandled(page)).toBe(false)
  await give(page, 'paste', [picture()])
  expect(await wasHandled(page)).toBe(true)
  await expect(unsent(page)).toHaveCount(1)
})

test('adds a picture file from the disk, and does not paste its name', async ({ page, folder }) => {
  await writeFile(join(folder, 'shot.png'), png)
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.type = 'file'
    input.id = 'test-files'
    document.body.append(input)
  })
  await page.locator('#test-files').setInputFiles(join(folder, 'shot.png'))
  await message(page).evaluate((target) => {
    const transfer = new DataTransfer()
    transfer.items.add(document.querySelector<HTMLInputElement>('#test-files')!.files![0])
    transfer.setData('text/plain', 'shot')
    const options = { bubbles: true, cancelable: true, clipboardData: transfer }
    document.body.dataset.handled = String(!target.dispatchEvent(new ClipboardEvent('paste', options)))
  })
  expect(await wasHandled(page)).toBe(true)
  await expect(unsent(page)).toHaveCount(1)
  await expect(message(page)).toHaveValue('')
})

test('adds only pictures in the limits, and says why until the next change', async ({ page }) => {
  const wrongType = 'Anvil can add only PNG, JPEG, GIF and WebP pictures.'
  const tooLarge = 'This picture is larger than 5 MB.'
  const tooMany = 'A prompt can have 20 pictures at most.'
  await give(page, 'drop', [
    picture('limit.png', 5_000_000),
    picture('large.png', 5_000_001),
    { name: 'text.png', data: Buffer.from('text') }
  ])
  await expect(problem(page)).toHaveText(`${tooLarge}\n${wrongType}`)
  await expect(unsent(page)).toHaveCount(1)
  await page.getByRole('button', { name: 'Remove picture 1' }).click()
  await expect(problem(page)).toHaveCount(0)
  await give(page, 'drop', Array.from({ length: 19 }, () => picture()))
  await expect(unsent(page)).toHaveCount(19)
  await expect(problem(page)).toHaveCount(0)
  await give(page, 'drop', [picture(), picture()])
  await expect(unsent(page)).toHaveCount(20)
  await expect(problem(page)).toHaveText(tooMany)
  await give(page, 'drop', [picture()])
  await expect(unsent(page)).toHaveCount(20)
  await expect(problem(page)).toHaveText(tooMany)
})

test('keeps the order of a slow and a quick picture', async ({ anvil, page, claude, folder }) => {
  await startConversation(anvil, page, claude, folder)
  await giveInTurn(page, 'paste', [
    [picture('large.png', 4_900_000)],
    [{ name: 'small.gif', data: starts.gif }]
  ])
  await expect(unsent(page)).toHaveCount(2)
  await sendPrompt(page, claude, 'Look')
  expect(claude.prompts.at(-1)!.text).toMatchObject([
    { source: { media_type: 'image/png' } },
    { source: { media_type: 'image/gif' } },
    { text: 'Look' }
  ])
})

test('says why it refused a file that came after a slow picture', async ({ page }) => {
  await giveInTurn(page, 'paste', [
    [picture('large.png', 4_900_000)],
    [{ name: 'notes.txt', data: Buffer.from('text') }]
  ])
  await expect(unsent(page)).toHaveCount(1)
  await expect(problem(page)).toHaveText('Anvil can add only PNG, JPEG, GIF and WebP pictures.')
})

test('brings back older messages past a sent picture with no text', async ({ anvil, page, claude, folder }) => {
  await startConversation(anvil, page, claude, folder)
  await give(page, 'paste', [picture()])
  await send(page).click()
  await expect(sent(page)).toHaveCount(1)
  await sendPrompt(page, claude, 'Last')
  await expect(visible(page, '.prompt').last()).toHaveText('Last')
  for (const text of ['Last', 'Hello']) {
    await message(page).press('ArrowUp')
    await expect(message(page)).toHaveValue(text)
  }
  for (const text of ['Last', '']) {
    await message(page).press('ArrowDown')
    await expect(message(page)).toHaveValue(text)
  }
})

test('keeps sent and unsent pictures and their message when the user dismisses an error', async ({ anvil, page, claude, folder }) => {
  await startConversation(anvil, page, claude, folder)
  await give(page, 'paste', [picture()])
  await expect(unsent(page)).toHaveCount(1)
  await sendPrompt(page, claude, 'Look')
  claude.fail('API Error: overloaded')
  await give(page, 'paste', [picture(), { name: 'notes.txt', data: Buffer.from('text') }])
  await expect(problem(page)).toBeVisible()
  await page.getByRole('button', { name: 'Dismiss' }).click()
  await expect(visible(page, '.notice')).toHaveCount(0)
  await expect(problem(page)).toBeVisible()
  await expect(unsent(page)).toHaveCount(1)
  await expect.poll(() => loadedCount(page)).toBe(1)
})

test('does nothing with a file that the user drops outside the prompt box', async ({ page }) => {
  await give(page, 'drop', [picture()], '', 'h1')
  expect(await wasHandled(page)).toBe(false)
  await expect(unsent(page)).toHaveCount(0)
})

test.describe('conversation that cannot continue', () => {
  test.beforeEach(async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    claude.exit(3)
    await expect(visible(page, '.notice')).toHaveCount(1)
    await give(page, 'paste', [picture()])
    await expect(unsent(page)).toHaveCount(1)
    await sendPrompt(page, claude, 'Next')
  })

  test('sends the pictures again in the new conversation', async ({ page, claude }) => {
    await lose(page, claude)
    await expect(unsent(page)).toHaveCount(1)
    await expect(page.getByRole('button', { name: /Remove picture/ })).toHaveCount(0)
    await expect(sent(page)).toHaveCount(0)
    await page.getByRole('button', { name: 'Start new conversation' }).click()
    await expect.poll(() => claude.prompts.length).toBe(3)
    expect(claude.prompts[2].text).toEqual(claude.prompts[1].text)
    await expect.poll(() => loadedCount(page)).toBe(1)
    await expect(unsent(page)).toHaveCount(0)
  })

  test('puts the pictures back before later ones after Cancel, also over the limit', async ({ page, claude }) => {
    await give(page, 'drop', Array.from({ length: 20 }, () => ({ name: 'a.gif', data: starts.gif })))
    await expect(unsent(page)).toHaveCount(20)
    await lose(page, claude)
    await expect(unsent(page)).toHaveCount(1)
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(unsent(page)).toHaveCount(21)
    await expect(message(page)).toHaveValue('Next')
    await sendPrompt(page, claude, 'Changed')
    const content = claude.prompts.at(-1)!.text as unknown as object[]
    expect(content).toHaveLength(22)
    expect(content.slice(0, 2)).toEqual([contentOf('png'), contentOf('gif')])
  })
})

test('deletes the pictures of a closed session from all files', async ({ anvil, page, claude, claudes, folder, dataFolder }) => {
  await startConversation(anvil, page, claude, folder)
  await give(page, 'paste', [{ name: 'a.gif', data: Buffer.from('GIF89aSecretPicture') }])
  await expect(unsent(page)).toHaveCount(1)
  await sendPrompt(page, claude, 'Look')
  const isSaved = async () => {
    const files = (await readdir(dataFolder)).filter((name) => name.startsWith('anvil-dev.db'))
    const contents = await Promise.all(files.map((name) => readFile(join(dataFolder, name))))
    return contents.some((content) => content.includes('SecretPicture'))
  }
  expect(await isSaved()).toBe(true)
  await startNext(page, claudes, 'Second')
  await page.locator('.tabs').getByRole('button', { name: 'Close Hello' }).click()
  await confirmClose(page)
  await expect(page.locator('.tab-title')).toHaveText(['Second'])
  expect(await isSaved()).toBe(false)
})

test('sends and shows a picture that it cannot save, and saves it when Anvil quits', async ({ anvil, page, claude, folder, dataFolder, launch }) => {
  await startConversation(anvil, page, claude, folder)
  const other = new DatabaseSync(join(dataFolder, 'anvil-dev.db'), { timeout: 5000 })
  other.exec('BEGIN EXCLUSIVE')
  await give(page, 'paste', [picture()])
  await expect(unsent(page)).toHaveCount(1)
  await sendPrompt(page, claude, 'Look')
  expect(claude.prompts.at(-1)!.text).toEqual([contentOf('png'), { type: 'text', text: 'Look' }])
  await expect.poll(() => loadedCount(page)).toBe(1)
  other.close()
  await quitForShutdown(anvil)
  const after = await (await launch()).firstWindow()
  await expect.poll(() => loadedCount(after)).toBe(1)
})
