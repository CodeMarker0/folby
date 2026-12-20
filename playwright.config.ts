import { defineConfig } from '@playwright/test'

const webkit = process.env.FOLBY_WEBKIT === '1'
const port = webkit ? 15304 : 15303
const baseURL = 'http://127.0.0.1:' + port

export default defineConfig({
  timeout: webkit ? 60000 : 30000,
  testDir: 'tests',
  testMatch: /.*\.spec\.ts/,
  workers: 1,
  use: {
    locale: 'zh-CN',
    baseURL,
    browserName: webkit ? 'webkit' : 'chromium',
    channel: webkit || process.env.CI ? undefined : 'chrome',
    viewport: { width: 1232, height: 812 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run dev -- --port ' + port,
    url: baseURL,
    env: { FOLBY_TEST_PORT: String(port) },
    reuseExistingServer: false,
  },
})
