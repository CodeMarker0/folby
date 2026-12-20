// Provide previously extracted *trusted* 1.0 and 1.1 release directories.
// Both launches use disposable copies. The fixture does not touch AppData.
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { strict as assert } from 'node:assert'
import { expect } from '@playwright/test'
import { setTimeout as wait } from 'node:timers/promises'
import {
  home,
  exe,
  documentPath,
  root,
  launch,
  invoke,
  button,
  waitUntilExit,
  results,
  record,
} from './desktop-test.mjs'

assert(process.argv[2] && process.argv[3], 'Specify the previous and current binary directories')
const upgrade = resolve(process.argv[3])
let running
try {
  running = await launch()
  let { page, child } = running
  assert((await page.title()).includes('栖页'), 'Expected the previous build first')
  const original = await readFile(documentPath, 'utf8')
  const art = await readFile(join(root, '插图', '湖上.webp'))
  await button(page, '切换主题').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('云从山间来。')
  await page.keyboard.press('Control+s')
  await expect.poll(() => readFile(documentPath, 'utf8')).toBe(original + '云从山间来。')
  const saved = await readFile(documentPath, 'utf8')
  const versions = await invoke(page, 'list_history', { path: documentPath })
  assert(versions.length === 1)
  await page.keyboard.insertText('旧版未保存的内容。🌲')
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText('无路径的草稿。')
  await expect.poll(async () => (await invoke(page, 'list_drafts')).length, { timeout: 9000 }).toBe(2)
  await expect.poll(async () => (await invoke(page, 'load_settings')).theme).toBe('dark')
  child.kill()
  await waitUntilExit(child)
  await wait(1500)
  record(
    'Created a previous-version portable workspace, including an edited starter, history, preferences and two recovery drafts',
  )
  await copyFile(join(upgrade, 'Folby.exe'), exe)
  await copyFile(join(upgrade, 'WebView2Loader.dll'), join(home, 'WebView2Loader.dll')).catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
  running = await launch()
  page = running.page
  child = running.child
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await expect(page.locator('.tab')).toHaveCount(2)
  const locale = await page.locator('html').getAttribute('lang')
  let labels = {
    'zh-CN': ['恢复', '关闭窗口', '不保存'],
    en: ['Recovered', 'Close window', 'Don’t save'],
    ja: ['復元しました', 'ウィンドウを閉じる', '保存しない'],
  }[locale]
  if (!labels) {
    const languages = JSON.parse(await readFile('src-tauri/languages.json', 'utf8'))
    assert(Object.hasOwn(languages, locale), 'Expected a supported system language')
    const dict = JSON.parse(await readFile('src-tauri/locales/' + locale + '.json', 'utf8'))
    labels = [dict['已从本机恢复未保存的草稿。'], dict['关闭窗口'], dict['不保存']]
  }
  assert.equal((await invoke(page, 'load_settings')).language ?? 'system', 'system')
  const restored = await invoke(page, 'list_drafts')
  assert(restored.some((d) => !d.path && d.text === '无路径的草稿。'))
  assert(restored.some((d) => d.path && d.text === saved + '旧版未保存的内容。🌲'))
  assert.equal(await readFile(documentPath, 'utf8'), saved)
  assert.deepEqual(await readFile(join(root, '插图', '湖上.webp')), art)
  const old = await invoke(page, 'read_history', { path: documentPath, id: versions[0].id })
  assert.equal(old, original)
  record(
    'New binary recovered both drafts and the theme, and left the original artwork, file and snapshot intact',
  )
  await page
    .locator('.tab')
    .filter({ hasText: '湖上清晨' })
    .click({ position: { x: 22, y: 16 } })
  await expect(page.locator('#warning')).toContainText(labels[0])
  await page.keyboard.press('Control+s')
  await expect.poll(() => readFile(documentPath, 'utf8')).toBe(saved + '旧版未保存的内容。🌲')
  await expect.poll(async () => (await invoke(page, 'list_draft_ids')).length).toBe(1)
  await button(page, labels[1]).click()
  await button(page, labels[2]).click()
  await waitUntilExit(child)
  record(
    'Manual save wrote exactly the selected recovery and discarded only the explicitly declined draft',
  )
  assert.deepEqual(results.errors, [])
  results.passed = true
} catch (e) {
  results.failure = String(e).slice(0, 300)
  console.error(results.failure)
  await running?.page
    ?.screenshot({ path: join(home, 'upgrade-error.png'), timeout: 2000 })
    .catch(() => {})
  process.exitCode = 1
} finally {
  if (running?.child.exitCode === null) running.child.kill()
  await writeFile(join(home, 'upgrade.json'), JSON.stringify(results, null, 2))
}
