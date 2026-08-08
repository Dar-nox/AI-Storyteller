import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

/**
 * Three separate builds. The main and preload bundles keep their dependencies
 * external (`externalizeDepsPlugin`) because native modules like better-sqlite3
 * and subprocess-spawning packages like the Claude Agent SDK cannot be bundled.
 */
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: 'out/main',
      lib: { entry: 'electron/main.ts', formats: ['cjs'], fileName: () => 'main.js' },
    },
  },

  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: 'out/preload',
      lib: { entry: 'electron/preload.ts', formats: ['cjs'], fileName: () => 'preload.js' },
    },
  },

  renderer: {
    root: 'src',
    plugins: [react()],
    resolve: {
      alias: {
        '@': new URL('./src', import.meta.url).pathname,
        '@shared': new URL('./shared', import.meta.url).pathname,
      },
    },
    build: {
      outDir: '../out/renderer',
      emptyOutDir: true,
      rollupOptions: { input: 'src/index.html' },
    },
  },
})
