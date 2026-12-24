import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  workers: process.env.CI ? 2 : 1,
  timeout: 60000,
  use: {
    baseURL: 'http://127.0.0.1:4180',
    locale: 'zh-CN',
    viewport: { width: 1280, height: 830 },
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium', channel: process.env.CI ? undefined : 'chrome' },
    },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
  webServer: {
    command: 'npm run preview:web',
    cwd: '..',
    url: 'http://127.0.0.1:4180',
    reuseExistingServer: false,
  },
  outputDir: '../test-results/web',
})
