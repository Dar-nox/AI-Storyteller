import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['electron/**/*.test.ts', 'shared/**/*.test.ts', 'src/**/*.test.ts'],
    // Live provider tests spawn real CLIs and can legitimately take a while.
    testTimeout: 180_000,
    hookTimeout: 60_000,
  },
})
