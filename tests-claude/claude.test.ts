import { _electron, expect, test } from '@playwright/test'
import { tmpdir } from 'node:os'

test('gets an answer from the real Claude Code', async () => {
  const anvil = await _electron.launch({ args: ['.'] })
  await anvil.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, tmpdir())
  const page = await anvil.firstWindow()
  await page.getByRole('button', { name: 'Select a folder' }).click()
  await page.getByLabel('Message').fill('Reply with only the word ready.')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.getByRole('status')).toHaveText('Working')
  await expect(page.getByRole('status')).toHaveCount(0, { timeout: 100_000 })
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.locator('.answer')).toHaveText(/ready/i)
  await anvil.close()
})
