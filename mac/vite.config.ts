import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

export default defineConfig({
  root: fileURLToPath(new URL('./ui', import.meta.url)),
  base: './',
  plugins: [react()],
  // The root PostCSS config is for the other app's Tailwind.
  css: { postcss: {} },
  build: { outDir: fileURLToPath(new URL('./dist/ui', import.meta.url)), emptyOutDir: true },
})
