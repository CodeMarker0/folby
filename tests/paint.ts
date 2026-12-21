import type { Page } from '@playwright/test'

// On Windows, headless WebKit can withhold animation frames until the first paint.
export async function ensureFirstPaint(page: Page) {
  if (process.platform === 'win32' && page.context().browser()?.browserType().name() === 'webkit')
    await page.screenshot({ clip: { x: 0, y: 0, width: 1, height: 1 } })
}
