import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

export default defineConfig({
  main: { build: { minify: true } },
  preload: {},
  renderer: { plugins: [react()], build: { minify: true } }
})
