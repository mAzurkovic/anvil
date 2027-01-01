import { defineConfig } from '@playwright/test'

export default defineConfig({
  workers: 1,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: { trace: process.env.CI ? 'retain-on-failure' : 'off' },
  expect: { timeout: process.env.CI ? 15_000 : 5_000 }
})
