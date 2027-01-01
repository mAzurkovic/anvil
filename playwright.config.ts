import { defineConfig } from '@playwright/test'

const macOnly = ['install.test.ts', 'terminal.test.ts']

export default defineConfig({
  testDir: 'tests',
  testIgnore: process.platform === 'darwin' ? [] : macOnly,
  fullyParallel: true,
  // The late updates of the screen make the longest tests take about 25 seconds.
  timeout: Number(process.env.SCREEN_DELAY_MS) ? 60_000 : 30_000
})
