import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'

const webkit = process.env.TEST_WEBKIT === '1'
export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.native.ts',
  outputDir: webkit ? 'test-results/telegram-webkit' : 'test-results/telegram',
  workers: 1,
  timeout: webkit ? 90000 : 45000,
  expect: { timeout: 7000 },
  use: {
    baseURL: 'https://app123456.tgcloud.ai',
    browserName: webkit ? 'webkit' : 'chromium',
    serviceWorkers: 'block',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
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
