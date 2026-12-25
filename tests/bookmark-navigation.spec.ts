import { expect, test } from '@playwright/test'

test('rendered bookmark jumps reach an off-screen heading, even with a fenced decoy', async ({
  page,
}) => {
  const target = '<a id="concepts"></a>'
  const heading = '易混概念与常见误答'
  const text = [
    '# 面试笔记',
    '',
    '[易混概念](#concepts) · [正文](#top)',
    '',
    '~~~html',
    target,
    '~~~',
    '',
    '面试记录，继续回答。\n\n'.repeat(13000),
    target,
    '',
    '# ' + heading,
    '',
    '这一段作为目标。',
    '',
    '内容\n\n'.repeat(180),
  ].join('\n')
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText(text)
  await page.keyboard.press('Control+Home')
  await page.locator('[data-qy-link="#concepts"]').first().click()
  const title = page.locator('.cm-line.qy-heading').filter({ hasText: heading })
  await expect(title).toBeInViewport()
  await expect
    .poll(() =>
      title.evaluate(
        (el) => el.getBoundingClientRect().top - el.closest('.cm-scroller')!.getBoundingClientRect().top,
      ),
    )
    .toBeLessThan(130)
  await expect(page.locator('.cm-content')).not.toContainText(target)
  await page.keyboard.press('Control+/')
  await expect(page.locator('.cm-content')).toContainText(target)
  await page.keyboard.press('Control+/')
  await page.keyboard.press('Control+Home')
  await page
    .locator('[data-qy-link="#concepts"]')
    .first()
    .click({ modifiers: ['Control'] })
  await expect(title).toBeInViewport()
})
