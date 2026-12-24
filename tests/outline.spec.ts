import { expect, test, type Page } from '@playwright/test'
import { ensureFirstPaint } from './paint'

async function paste(page: Page, text: string) {
  await page.locator('.cm-content').evaluate((target, raw) => {
    const data = new DataTransfer()
    data.setData('text/plain', raw)
    target.dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
    )
  }, text)
}

test('outline jumps leave space below the heading in live and source mode', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.keyboard.press('Control+n')
  const paragraphs = '段落内容。\n\n'.repeat(45)
  await paste(page, '# 开篇\n\n' + paragraphs + '## 导航目标\n\n' + paragraphs)
  for (const mode of ['live', 'source', 'typewriter']) {
    if (mode === 'source') await page.keyboard.press('Control+Slash')
    if (mode === 'typewriter') {
      await page.keyboard.press('Control+Slash')
      await page.keyboard.press('F9')
    }
    await page.keyboard.press('Control+Home')
    await page.locator('.outline-item').filter({ hasText: '导航目标' }).click()
    await expect
      .poll(
        () =>
          page
            .locator('.cm-line')
            .filter({ hasText: '导航目标' })
            .evaluate((line) => {
              const viewport = line.closest('.cm-scroller')!
              const margin = line.getBoundingClientRect().top - viewport.getBoundingClientRect().top
              return margin >= 12 && margin <= 65
            }),
        { message: mode },
      )
      .toBe(true)
    await expect(page.locator('.outline-item.current')).toHaveText('导航目标')
    await expect(page.locator('.cm-content')).toBeFocused()
  }
})

test('scrolling across dense linked tables keeps distant outline targets rendered', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.keyboard.press('Control+n')
  const chapters = Array.from({ length: 320 }, (_, i) => {
    const rows = Array.from(
      { length: 12 },
      (_, j) => '| [资料][ref] | 记录 ' + i + '-' + j + ' | ' + '正文说明。'.repeat(8) + ' |',
    )
    return ['## 章节 ' + i, '', '| 链接 | 编号 | 内容 |', '|---|---|---|', ...rows, '', ''].join('\n')
  })
  await ensureFirstPaint(page)
  await paste(page, chapters.join('') + '[ref]: https://example.org/')
  await expect(page.locator('.position')).toContainText('行 5441')
  await page.keyboard.press('Control+Home')
  await expect(page.locator('.qy-h2').first()).toContainText('章节 0')
  const scroller = page.locator('.cm-scroller')
  const readPage = () =>
    scroller.evaluate((el) => {
      const bounds = el.getBoundingClientRect()
      const rows = Array.from(el.querySelectorAll('tr, .cm-line')).filter((line) => {
        const rect = line.getBoundingClientRect()
        return rect.bottom > bounds.top && rect.top < bounds.bottom
      })
      const records = rows.flatMap((row) => {
        const match = row.textContent?.match(/记录 (\d+)-(\d+)/)
        return match ? [Number(match[1]) * 12 + Number(match[2])] : []
      })
      const raw = rows.some(
        (row) => row.matches('.cm-line:not(.qy-heading)') && /^(?:## |\|)/.test(row.textContent!),
      )
      return { first: records[0], last: records.at(-1)!, raw }
    })
  await expect(page.locator('.qy-h2').first()).toBeInViewport()
  await scroller.evaluate(async (el) => {
    el.scrollTop = 0
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  await expect.poll(async () => (await readPage()).first).toBe(0)
  let previous = await readPage()
  for (const direction of [1, -1]) {
    for (let i = 0; i < 28; i++) {
      await scroller.evaluate((el, step) => {
        el.scrollTop += step * el.clientHeight * 0.78
      }, direction)
      await expect
        .poll(async () => {
          const { first, last } = await readPage()
          return direction > 0 ? last > previous.last : first < previous.first
        })
        .toBe(true)
      const current = await readPage()
      expect(current.raw).toBe(false)
      expect(current.first).toBeLessThanOrEqual(previous.last + 1)
      expect(current.last).toBeGreaterThanOrEqual(previous.first - 1)
      previous = current
    }
  }
  for (const index of [313, 3, 157, 0, 314]) {
    await page
      .locator('.outline-item')
      .first()
      .evaluate((item, i) => {
        const list = item.parentElement!
        list.parentElement!.scrollTop = (i * list.offsetHeight) / 320
      }, index)
    await page.locator('.outline-item[data-index="' + index + '"] .outline-label').click()
    const title = page.locator('.qy-h2').filter({ hasText: new RegExp('章节 ' + index + '$') })
    await expect(title).toBeInViewport()
    await expect(
      page.locator('td').filter({ hasText: new RegExp('^记录 ' + index + '-0$') }),
    ).toBeInViewport()
    await expect.poll(async () => (await readPage()).raw).toBe(false)
  }
})

test('large outline draws only the viewport and follows changes before hidden headings', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.keyboard.press('Control+n')
  // Exercise the real DOM paste/input path, independent of the dev file adapter.
  const text = Array.from(
    { length: 14000 },
    (_, i) => '## 第 ' + (i + 1) + ' 章\n\n写一段中文。\n\n',
  ).join('')
  await paste(page, text)
  await expect(page.locator('.position')).toContainText('行 56001')
  await expect(page.locator('.outline-item.current')).toHaveText('第 14000 章', { timeout: 10000 })
  expect(await page.locator('.outline-item').count()).toBeLessThan(45)
  await page.keyboard.press('Control+Home')
  await expect(page.locator('.outline-item.current')).toHaveText('第 1 章')
  await page.keyboard.insertText('# 序章\n\n')
  await expect(page.locator('.outline-item').first()).toHaveText('序章')
  await page.locator('.outline-item').first().focus()
  await page.keyboard.press('End')
  await expect(page.locator('.outline-item').last()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('.position')).toContainText('行 55999')
  await expect(page.locator('.outline-item.current')).toHaveText('第 14000 章')
  await page.keyboard.press('Control+e')
  await expect(page.locator('.mode-label')).toContainText('源码')
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('## 终章')
  await expect(page.locator('.outline-item.current')).toHaveText('终章')
  await page.keyboard.press('Control+n')
  await expect(page.locator('.outline-item')).toHaveCount(0)
  await page.waitForTimeout(600)
  await expect(page.locator('.stat-text')).toContainText('0 字')
})
test('a long document edit never regresses to a pending earlier snapshot after a tab switch', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.keyboard.press('Control+n')
  await paste(page, '# 首篇\n\n' + '第一个文本。\n'.repeat(15000))
  await page.keyboard.press('Control+n')
  await paste(page, '# 次篇\n\n' + '新稿。\n'.repeat(6000))
  await expect(page.locator('.outline-item')).toHaveText('次篇')
  await expect(page.locator('.stat-text')).toContainText('12,002 字')
  await page.keyboard.press('Control+Tab')
  await expect(page.locator('.outline-item').first()).toHaveText('湖上清晨')
  await page.keyboard.press('Control+Tab')
  await expect(page.locator('.outline-item')).toHaveText('首篇')
  await expect(page.locator('.stat-text')).toContainText('75,002 字')
})
