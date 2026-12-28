import { _electron, expect, test } from '@playwright/test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('reads a file and answers with the real Claude Code', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'anvil-'))
  await writeFile(join(folder, 'note.txt'), 'ready')
  const anvil = await _electron.launch({ args: ['.'] })
  await anvil.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, folder)
  const page = await anvil.firstWindow()
  await page.getByRole('button', { name: 'Select a folder' }).click()
  await page.getByLabel('Message').fill('Read note.txt and reply with only its text.')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.getByRole('status')).toHaveText('Working')
  await expect(page.getByRole('status')).toHaveCount(0, { timeout: 100_000 })
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.locator('.action-line span')).toHaveText(['Read', 'note.txt', '1 line'])
  await expect(page.locator('.answer').last()).toHaveText(/ready/i)
  await anvil.close()
  await rm(folder, { recursive: true })
})
