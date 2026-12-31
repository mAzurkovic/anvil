import { _electron } from '@playwright/test'
import { join } from 'node:path'
import { expect, hiddenArgs, modelMenu, provider, selectFolder, test } from '../tests/anvil'

test('answers a prompt with the real Codex', async ({ dataFolder, folder }) => {
  const anvil = await _electron.launch({
    args: [...hiddenArgs, `--user-data-dir=${dataFolder}`],
    env: { ...(process.env as Record<string, string>), ANVIL_CLAUDE_PATH: join(folder, 'none') }
  })
  const page = await anvil.firstWindow()
  await selectFolder(anvil, page, folder)
  await page.getByRole('button', { name: /^Model and effort: / }).click()
  await provider(page, 'ChatGPT').click()
  const models = modelMenu(page).getByRole('button')
  await models.first().click({ timeout: 30_000 })
  await page.getByLabel('Message').fill('Reply with only the word ready.')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.getByRole('status')).toHaveText('Working')
  await expect(page.getByRole('status')).toHaveCount(0, { timeout: 100_000 })
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.locator('.answer').last()).toHaveText(/ready/i)
  await anvil.close()
})
