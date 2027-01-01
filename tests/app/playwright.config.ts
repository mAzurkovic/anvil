import { defineConfig } from '@playwright/test'

export default defineConfig({
  workers: 1,
  retries: process.env.CI ? 2 : 0,
  expect: { timeout: process.env.CI ? 15_000 : 5_000 }
})
