import { _electron, expect, test as base } from '@playwright/test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const test = base.extend<{ dataFolder: string }>({
  dataFolder: async ({}, use) => {
    const folder = await mkdtemp(join(tmpdir(), 'anvil-data-'))
    await use(folder)
    await rm(folder, { recursive: true, maxRetries: 5 })
  }
})

async function startConversation(
  dataFolder: string,
  folder: string,
  prompt: string,
  env: Record<string, string> = {}
) {
  const anvil = await _electron.launch({
    args: ['-r', join(__dirname, '../tests/hidden.cjs'), '.', `--user-data-dir=${dataFolder}`],
    env: { ...(process.env as Record<string, string>), ...env }
  })
  await anvil.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, folder)
  const page = await anvil.firstWindow()
  await page.getByRole('button', { name: 'Select a folder' }).click()
  await page.getByLabel('Message').fill(prompt)
  await page.getByRole('button', { name: 'Send' }).click()
  return { anvil, page }
}

test('reads a file and answers with the real Claude Code', async ({ dataFolder }) => {
  const folder = await mkdtemp(join(tmpdir(), 'anvil-'))
  await writeFile(join(folder, 'note.txt'), 'ready')
  const { anvil, page } = await startConversation(
    dataFolder,
    folder,
    'Read note.txt and reply with only its text.'
  )
  await expect(page.getByRole('status')).toHaveText('Working')
  await expect(page.getByRole('status')).toHaveCount(0, { timeout: 100_000 })
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.locator('.action-line span')).toHaveText(['Read', 'note.txt', '1 line'])
  await expect(page.locator('.answer').last()).toHaveText(/ready/i)
  await anvil.close()
  await rm(folder, { recursive: true })
})

test('stops the real Claude Code while it has no network connection', async ({ dataFolder }) => {
  const { anvil, page } = await startConversation(dataFolder, tmpdir(), 'Hello', {
    ANTHROPIC_API_KEY: 'none',
    ANTHROPIC_BASE_URL: 'http://127.0.0.1:1'
  })
  await page.waitForTimeout(5000)
  await expect(page.getByRole('status')).toHaveText('Working')
  await page.getByRole('button', { name: 'Stop' }).click()
  await expect(page.getByRole('status')).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await anvil.close()
})
