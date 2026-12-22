import { expect, test, type Page } from '@playwright/test'

// Intercept the browser dialog at the last step. Loading the article, embedding
// media, preparing the print stylesheet and tearing it down remain real.
async function start(page: Page, apple = false) {
  const prints: { title: string; article: string; editor: boolean; table: boolean }[] = []
  await page.exposeFunction('capturePrint', (value: (typeof prints)[number]) => prints.push(value))
  await page.addInitScript((mac) => {
    if (mac) Object.defineProperty(navigator, 'platform', { value: 'MacIntel' })
    const descriptor = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow')!
    Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
      ...descriptor,
      get() {
        const win = descriptor.get!.call(this) as Window | null
        if (win)
          win.print = () => {
            const doc = win.document
            const host = window as typeof window & { capturePrint: (r: unknown) => void }
            host.capturePrint({
              title: doc.title,
              article: doc.querySelector('article')!.textContent,
              editor: !!doc.querySelector('#workspace,.cm-editor'),
              table: !!doc.querySelector('table'),
            })
            win.dispatchEvent(new Event('afterprint'))
          }
        return win
      },
    })
  }, apple)
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.keyboard.press(apple ? 'Meta+n' : 'Control+n')
  await page.keyboard.insertText(
    '# 打印测试\n\n这是一份**未保存**的草稿\n\n| A | B |\n|---|---|\n| 甲 | 乙 |\n',
  )
  return prints
}
for (const apple of [false, true])
  test(
    (apple ? 'macOS' : 'Windows/Linux') + ' print uses the article and quick open stays separate',
    async ({ page }) => {
      const prints = await start(page, apple)
      const title = await page.title()
      await expect(page.locator('.quick kbd')).toHaveText(apple ? '⌃Q' : 'Ctrl Q')
      await page.keyboard.press('Control+q')
      await expect(page.locator('dialog.palette input')).toBeFocused()
      await page.keyboard.press('Escape')
      expect(prints).toEqual([])
      await page.locator('.cm-content').focus()
      await page.keyboard.press(apple ? 'Meta+Slash' : 'Control+Slash')
      await page.keyboard.press(apple ? 'Meta+p' : 'Control+p')
      await expect.poll(() => prints.length).toBe(1)
      expect(prints[0]).toMatchObject({ title: '打印测试', editor: false, table: true })
      expect(prints[0].article).toContain('这是一份未保存的草稿')
      await expect(page).toHaveTitle(title)
      await expect(page.locator('iframe,dialog.palette')).toHaveCount(0)
      await expect(page.locator('.qy-source .cm-content')).toContainText('**未保存**')
      await page.getByRole('button', { name: '导出', exact: true }).click()
      const command = page.getByRole('menuitem', { name: /打印/ })
      await expect(command).toContainText(apple ? '⌘P' : 'Ctrl P')
      await command.click()
      await expect.poll(() => prints.length).toBe(2)
      await expect(page.locator('iframe')).toHaveCount(0)
    },
  )
