import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'

const webkit = process.env.TEST_WEBKIT === '1'
export default defineConfig({
  outputDir: webkit ? 'test-results/webkit' : 'test-results/chromium',
  testDir: 'tests',
  testMatch: '**/*.spec.ts',
  workers: 1,
  timeout: webkit ? 90000 : 45000,
  expect: { timeout: 7000 },
  use: {
    browserName: webkit ? 'webkit' : 'chromium',
    ignoreHTTPSErrors: webkit,
    baseURL: process.env.TEST_BASE_URL || 'http://127.0.0.1:8787',
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      executablePath: webkit
        ? process.env.WEBKIT_EXECUTABLE
        : existsSync('/usr/bin/chromium')
          ? '/usr/bin/chromium'
          : undefined,
    },
  },
})
