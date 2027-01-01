import { defineConfig } from '@playwright/test'

const macOnly = ['install.test.ts', 'terminal.test.ts']
// These have their own commands, such as `npm run test:app`.
const ownCommand = ['**/tests/app/**', '**/tests/claude/**', '**/tests/codex/**']
const onGitHub = Boolean(process.env.CI)

export default defineConfig({
  testDir: 'tests',
  testIgnore: process.platform === 'darwin' ? ownCommand : [...ownCommand, ...macOnly],
  fullyParallel: true,
  // The machines of GitHub are sometimes slow. A test that passes only after a retry shows as flaky.
  retries: onGitHub ? 2 : 0,
  timeout: onGitHub || Number(process.env.SCREEN_DELAY_MS) ? 60_000 : 30_000,
  expect: { timeout: onGitHub ? 15_000 : 5_000 }
})
