import { test, expect, type Page } from '@playwright/test'
import { ensureFirstPaint } from './paint'

async function openLongArticle(page: Page, mixed: boolean) {
  await page.addInitScript((includeTables) => {
    const path = 'D:/Writing/long.md'
    const text = Array.from({ length: 2600 }, (_, i) => {
      const body = Array.from(
        { length: includeTables ? 3 : 18 },
        (_, n) => '〔' + i + '-' + n + '〕水面上有一只 **白鸟**。',
      ).join('')
      return (
        '## 第 ' +
        i +
        ' 章\n\n' +
        body +
        '\n\n' +
        (includeTables
          ? '| A | B |\n|---|---|\n| ' + i + ' | 春天 |\n\n~~~js\nconst x = ' + i + '\n~~~\n\n'
          : '')
      )
    }).join('')
    localStorage.setItem(
      'settings',
      JSON.stringify({
        language: 'zh-CN',
        initialized: true,
        restore: true,
        opened: [path],
        active: path,
        theme: 'light',
      }),
    )
    Object.assign(window, {
      testImageHandlers: new Map([
        ['read_file', () => ({ path, text, eol: 'LF', bom: false, modified: 0, version: '1' })],
      ]),
    })
  }, mixed)
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await ensureFirstPaint(page)
  await expect(page.locator('.tab.current')).toHaveText('long')
}

async function marker(page: Page, label?: string) {
  return page.locator('.cm-content').evaluate((content, label) => {
    const scroller = content.closest('.cm-scroller')!.getBoundingClientRect()
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT)
    let best = { label: '', top: Infinity }
    while (walker.nextNode()) {
      const node = walker.currentNode as Text
      for (const match of node.data.matchAll(/〔\d+-\d+〕/g)) {
        if (label && match[0] !== label) continue
        const r = document.createRange()
        r.setStart(node, match.index)
        r.setEnd(node, match.index + 1)
        const top = r.getBoundingClientRect().top - scroller.top
        if (label) return { label, top }
        if (top > 5 && top < best.top) best = { label: match[0], top }
      }
    }
    return best
  }, label)
}
async function scrollToPassage(page: Page) {
  await page.locator('.cm-scroller').evaluate((scroller) => {
    scroller.scrollTop = scroller.scrollHeight * 0.6
  })
  await expect.poll(async () => (await marker(page)).label).toMatch(/^〔[1-9]\d{3}-/)
  // Start both fixtures one visual row down from the top of the editor.
  const first = await marker(page)
  await page.locator('.cm-scroller').evaluate((v, top) => {
    v.scrollTop += top - 24
  }, first.top)
  await expect.poll(async () => Math.abs((await marker(page, first.label)).top - 24)).toBeLessThan(3)
  return marker(page, first.label)
}

for (const mixed of [false, true]) {
  test(
    'repeated source and theme changes keep the visible passage in ' +
      (mixed ? 'a document with tables and code' : 'wrapped paragraphs'),
    async ({ page }) => {
      await openLongArticle(page, mixed)
      const initial = await scrollToPassage(page)
      expect(initial.label).toBeTruthy()
      const status = page.locator('.position')
      await expect(status).toContainText('行 1，列 1')
      const toggle = page.getByRole('button', { name: '切换主题', exact: true })
      for (let i = 0; i < 6; i++) {
        await toggle.click()
        await page.keyboard.press('Control+Slash')
        await expect(page.locator(i % 2 ? '.qy-live' : '.qy-source')).toBeVisible()
        await expect
          .poll(async () => Math.abs((await marker(page, initial.label)).top - initial.top))
          .toBeLessThan(i % 2 ? 5 : 42)
      }
      await page.waitForTimeout(350)
      expect(Math.abs((await marker(page, initial.label)).top - initial.top)).toBeLessThan(5)
      await expect(status).toContainText('行 1，列 1')
      await expect(page.locator('#state')).toHaveText('已保存')
    },
  )
}

test('a visible caret stays on its screen row and a new scroll overrides the old position', async ({
  page,
}) => {
  await openLongArticle(page, false)
  const initial = await scrollToPassage(page)
  const scroller = page.locator('.cm-scroller')
  const box = (await scroller.boundingBox())!
  await page.mouse.click(box.x + box.width * 0.43, box.y + box.height * 0.63)
  const where = () =>
    page.evaluate(() => {
      const sel = getSelection()!
      const r = sel.getRangeAt(0).getBoundingClientRect()
      return r.top - document.querySelector('.cm-scroller')!.getBoundingClientRect().top
    })
  await page.keyboard.press('ArrowRight')
  await expect.poll(where).toBeGreaterThan(160)
  const row = await where()
  const position = await page.locator('.position').textContent()
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Control+Slash')
    await expect.poll(async () => Math.abs((await where()) - row)).toBeLessThan(5)
    await expect(page.locator('.position')).toHaveText(position!)
  }
  await page.keyboard.press('Control+Home')
  await expect(page.locator('.position')).toContainText('行 1，列 1')
  await scroller.evaluate((v) => {
    v.scrollTop = 0
  })
  await page.keyboard.press('Control+Slash')
  await expect.poll(() => scroller.evaluate((v) => v.scrollTop)).toBeLessThan(3)
  await expect(page.locator('.cm-content')).not.toContainText(initial.label)
  await page.keyboard.press('Control+End')
  const gap = () => scroller.evaluate((v) => v.scrollHeight - v.scrollTop - v.clientHeight)
  await expect(page.locator('.cm-content')).toContainText('〔2599-17〕')
  await scroller.evaluate((v) => {
    v.scrollTop = v.scrollHeight
  })
  await page.keyboard.press('Control+Slash')
  await expect.poll(gap).toBeLessThan(4)
})

test('a tall table stays at the same row in both modes even when the caret is far away', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await ensureFirstPaint(page)
  await page.keyboard.press('Control+n')
  const rows = Array.from({ length: 180 }, (_, i) => '| Section ' + i + ' | row-' + i + '-value |')
  await page.keyboard.insertText(
    ['Heading', '', '| Chapter | Marker |', '| --- | --- |', ...rows, '', 'End'].join('\n'),
  )
  const row = page.locator('tr').filter({ hasText: 'row-93-value' })
  await row.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const top = async () =>
    page.locator('.cm-scroller').evaluate((root) => {
      const item = [...root.querySelectorAll('.cm-line,tr')].find((line) =>
        line.textContent?.includes('row-93-value'),
      )
      return item ? item.getBoundingClientRect().top - root.getBoundingClientRect().top : -10000
    })
  await expect(row).toBeInViewport()
  const start = await top()
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Control+Slash')
    await expect(page.locator(i % 2 ? '.qy-live' : '.qy-source')).toBeVisible()
    await expect.poll(async () => Math.abs((await top()) - start)).toBeLessThan(20)
  }
})
