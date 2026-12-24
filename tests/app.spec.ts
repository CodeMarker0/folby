import { test, expect, type Page } from '@playwright/test'
import { ensureFirstPaint } from './paint'

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true })
}
test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await expect(page.locator('.tab.current')).toContainText('湖上清晨')
})
test('文件树、插图、大纲、跳转与状态统计', async ({ page }) => {
  await expect(page.locator('.qy-image img')).toBeVisible()
  await expect(page.locator('.outline-item')).toHaveCount(4)
  await page.getByText('下次出发前', { exact: true }).first().click()
  await expect(page.locator('.outline-item.current')).toHaveText('下次出发前')
  await button(page, '文稿统计').click()
  await expect(page.locator('.stats')).toContainText('1 / 3')
})
test('新文件、格式、切换标签保留撤销记录、保存、关闭', async ({ page }) => {
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText('An original 段落')
  await page.keyboard.press('Control+a')
  await button(page, '加粗').click()
  await page.keyboard.press('Control+e')
  await expect(page.locator('.cm-content')).toContainText('**An original 段落**')
  await page.keyboard.press('Control+Tab')
  await expect(page.locator('.tab.current')).toContainText('湖上清晨')
  await page.keyboard.press('Control+Tab')
  await page.keyboard.press('Control+z')
  await expect(page.locator('.cm-content')).toHaveText('An original 段落')
  await page.keyboard.press('Control+s')
  await expect(page.locator('#state')).toHaveText('已保存')
  await page.keyboard.press('Control+w')
  await expect(page.locator('.tab')).toHaveCount(1)
})
test('菜单关闭后恢复文稿撤销，输入框保留自己的撤销记录', async ({ page }) => {
  await page.keyboard.press('Control+n')
  const content = page.locator('.cm-content')
  await page.keyboard.insertText('保留正文')
  await page.keyboard.press('Control+q')
  await page.keyboard.insertText('清单')
  await page.keyboard.press('Control+z')
  await expect(content).toHaveText('保留正文')
  await page.keyboard.press('Escape')
  await page.locator('.app-menu').focus()
  await page.keyboard.press('Control+z')
  await expect(content).not.toContainText('保留正文')
  await page.locator('.app-menu').focus()
  await page.keyboard.press('Control+Shift+z')
  await expect(content).toHaveText('保留正文')
})
test('关闭未保存文稿时可取消或主动丢弃', async ({ page }) => {
  await ensureFirstPaint(page)
  await button(page, '新建文稿').first().click()
  await page.keyboard.insertText('保留这个想法。')
  await page.keyboard.press('Control+w')
  await button(page, '取消').click()
  await expect(page.locator('.cm-content')).toContainText('保留这个想法。')
  await page.keyboard.press('Control+w')
  await button(page, '不保存').click()
  await expect(page.locator('.tab')).toHaveCount(1)
})
test('斜杠菜单使用键盘插入，表格选择器和源码视图', async ({ page }) => {
  await page.keyboard.press('Control+n')
  await ensureFirstPaint(page)
  await page.keyboard.type('/')
  await expect(page.locator('.slash')).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await page.keyboard.insertText('查找')
  await page.keyboard.press('Control+e')
  await expect(page.locator('.cm-content')).toContainText('## 查找')
  await page.keyboard.press('End')
  await button(page, '表格').click()
  await button(page, '4 列 3 行').click()
  await expect(page.locator('.cm-content')).toContainText('列 4')
})
test('偏好设置、主题、搜索、专注和写作目标', async ({ page }) => {
  await page.keyboard.press('Control+,')
  await button(page, '深色').click()
  await page.keyboard.press('Escape')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.keyboard.press('Control+q')
  await page.keyboard.insertText('清单')
  await page.keyboard.press('Enter')
  await expect(page.locator('.tab.current')).toContainText('阅读清单')
  await page.keyboard.press('F8')
  await expect(page.locator('#sidebar')).not.toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#sidebar')).toBeVisible()
  await page.keyboard.press('Control+Shift+p')
  await page.keyboard.insertText('写作目标')
  await page.keyboard.press('Enter')
  await page.locator('.confirm input').fill('200')
  await page.keyboard.press('Enter')
  await expect(button(page, '文稿统计')).toContainText('字')
  await expect(page.locator('.goal')).toBeVisible()
})
test('中文排版建议可预览、应用和单步撤销', async ({ page }) => {
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText('今天写Rust代码,明天读书。')
  await page.keyboard.press('Control+Shift+l')
  await expect(page.locator('.suggestion')).toHaveCount(3)
  await button(page, '应用所选修改').click()
  await expect(page.locator('.cm-content')).toContainText('今天写 Rust 代码，明天读书。')
  await page.keyboard.press('Control+z')
  await expect(page.locator('.cm-content')).toHaveText('今天写Rust代码,明天读书。')
})
test('搜索其他文档中的文字并精确定位', async ({ page }) => {
  await page.keyboard.press('Control+Shift+f')
  await page.getByRole('textbox', { name: '全文搜索' }).fill('小王子')
  await expect(page.locator('.folder-search mark')).toHaveText('小王子')
  await page.keyboard.press('Enter')
  await expect(page.locator('.tab.current')).toContainText('阅读清单')
  await expect(page.locator('.stat-text')).toContainText('选中 3 字')
})
test('在大纲移动含有子标题的章节，撤销时保持层级', async ({ page }) => {
  await page.locator('.outline-item').filter({ hasText: '栈桥尽头' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '上移本节' }).click()
  await expect(page.locator('.outline-item')).toHaveText([
    '湖上清晨',
    '栈桥尽头',
    '下次出发前',
    '雾起时',
  ])
  await page.keyboard.press('Control+z')
  await expect(page.locator('.outline-item')).toHaveText([
    '湖上清晨',
    '雾起时',
    '栈桥尽头',
    '下次出发前',
  ])
})
test('窄窗口与工具栏收起后仍可操作', async ({ page }) => {
  for (const w of [660, 710, 820, 920, 1050, 1260, 1570]) {
    await page.setViewportSize({ width: w, height: 550 })
    expect(
      await page.locator('#toolbar').evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBeLessThanOrEqual(1)
  }
  await page.keyboard.press('Control+\\')
  await expect(page.locator('#sidebar')).toBeHidden()
  await button(page, '显示侧边栏').click()
  await expect(page.locator('#sidebar')).toBeVisible()
})
