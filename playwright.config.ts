import { defineConfig } from '@playwright/test'

const macOnly = ['install.test.ts', 'terminal.test.ts']

export default defineConfig({
  testDir: 'tests',
  testIgnore: process.platform === 'darwin' ? [] : macOnly,
  fullyParallel: true
})
