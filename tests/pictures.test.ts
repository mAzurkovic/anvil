import type { Page } from '@playwright/test'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  confirmClose,
  expect,
  quitForShutdown,
  selectFolder,
  sendPrompt,
  startConversation,
  startNext,
  test
} from './anvil'

const visible = (page: Page, selector: string) => page.locator(selector).filter({ visible: true })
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
