/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import UnoCSS from 'unocss/vite'
import { defineConfig } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))

export default defineConfig({
  root,
  plugins: [vue(), UnoCSS({ configFile: fileURLToPath(new URL('uno.config.ts', import.meta.url)) })],
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/target/**', '**/crates/**'] } },
  // The CSS minifier merges rules into :is(), raising specificity (px-3 beats pr-9); 24 KB unminified is fine.
  build: { target: 'es2022', cssMinify: false },
  test: { include: ['src/**/*.test.ts', 'modules/*/ui/**/*.test.ts'] },
})
