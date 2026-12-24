// Uses the real installed test executable. The data directory derives from
// the identifier set by windows-stage.ps1, never the live Folby identifier.
import { strict as assert } from 'node:assert'
import { join, resolve } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { expect } from '@playwright/test'
import { spawnSync } from 'node:child_process'
import { launchDesktop, waitUntilExit, invoke, button } from './desktop-launch.mjs'

const [id, phase, version, trial, latest] = process.argv.slice(2)
assert.match(id, /^[a-f0-9]{16}$/)
const release = /^\d+\.\d+\.\d+(?:-[A-Za-z0-9]+(?:[.-][A-Za-z0-9]+)*)?$/
assert.match(latest, release)
assert.match(version, release)
assert(['seed', 'recover', 'busy', 'reopen'].includes(phase))
assert.match(trial, /^[a-f0-9]{32}$/)
const work = resolve('.dev/lifecycle-' + id)
const home = join(work, trial)
const directory = join(home, '安装 Folby')
const exe = join(directory, 'FolbyQA' + id + '.exe')
const data = join(process.env.LOCALAPPDATA, 'studio.folby.test' + id)
const path = join(data, 'Folby 手记', '湖上清晨.md')
const image = join(data, 'Folby 手记', '插图', '湖上.webp')
const originalPath = join(home, 'original.txt')
const saved = '更新前保存的段落。🌿'
const recovered = '旧版本的草稿，尚未保存。'
const untitled = '無題の原稿 🌊'
const during = '拒绝强制退出。'
const after = '可以继续写。'
const results = { runs: [], errors: [] }
process.env.FOLBY_TEST_LANGUAGE = 'zh-CN'
const { page, child } = await launchDesktop({ home, exe, data, results })
const drafts = () => invoke(page, 'list_drafts')
const text = () => readFile(path, 'utf8')
const save = async (content) => {
  await page.keyboard.press('Control+s')
  await expect(page.locator('#state')).toHaveText('已保存')
  assert.equal(await text(), content)
}
const count = async (n) =>
  expect.poll(async () => (await invoke(page, 'list_draft_ids')).length, { timeout: 12000 }).toBe(n)
function expectBlocked(program, args) {
  const task = spawnSync(program, args, {
    windowsHide: true,
    windowsVerbatimArguments: true,
    timeout: 30000,
  })
  if (task.error) throw task.error
  assert.equal(task.status, 2, 'Busy editor must block ' + program)
  assert.equal(child.exitCode, null)
}
try {
  if (phase === 'seed') {
    await expect(page.locator('.tab.current')).toContainText('湖上清晨')
    const original = await text()
    await writeFile(originalPath, original)
    await writeFile(join(home, 'original.webp'), await readFile(image))
    if ((await page.locator('html').getAttribute('data-theme')) !== 'dark')
      await button(page, '切换主题').click()
    await page.locator('.cm-content').focus()
    await page.keyboard.press('Control+End')
    await page.keyboard.insertText(saved)
    await save(original + saved)
    await page.keyboard.insertText(recovered)
    await page.keyboard.press('Control+n')
    await page.keyboard.insertText(untitled)
    await count(2)
    await expect.poll(async () => (await invoke(page, 'load_settings')).theme).toBe('dark')
    if (latest !== version) {
      expectBlocked(join(work, latest + '.exe'), ['/S', '/NS', '/UPDATE'])
      expectBlocked(join(work, latest + '.exe'), ['/P', '/NS', '/UPDATE', '/R'])
      assert.equal(await text(), original + saved)
      await expect(page.locator('.cm-content')).toContainText(untitled)
      await count(2)
      console.log('Blocked update with active drafts', version, 'to', latest)
    }
    child.kill()
  } else {
    const original = await readFile(originalPath, 'utf8')
    const before = original + saved + recovered
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    assert.deepEqual(await readFile(image), await readFile(join(home, 'original.webp')))
    if (phase === 'recover') {
      const items = await drafts()
      assert(items.some((item) => !item.path && item.text === untitled))
      assert(items.some((item) => item.path && item.text === before))
      assert.equal(await text(), original + saved)
    } else {
      await count(0)
      assert.equal(await text(), phase === 'busy' ? before : before + during + after)
    }
    await page
      .locator('.tab')
      .filter({ hasText: '湖上清晨' })
      .click({ position: { x: 22, y: 16 } })
    const versions = await invoke(page, 'list_history', { path })
    assert(versions.length > 0)
    assert.equal(await invoke(page, 'read_history', { path, id: versions.at(-1).id }), original)
    if (phase === 'recover') {
      await save(before)
      await count(1)
      assert.equal((await drafts())[0].text, untitled)
    }
    if (phase === 'busy') {
      await page.locator('.cm-content').focus()
      await page.keyboard.press('Control+End')
      await page.keyboard.insertText(during)
      for (const [program, args] of [
        [join(work, version + '.exe'), ['/S', '/NS', '/UPDATE']],
        [join(work, version + '.exe'), ['/P', '/NS', '/UPDATE', '/R']],
        [join(directory, 'uninstall.exe'), ['/S', '_?=' + directory]],
      ]) {
        expectBlocked(program, args)
        assert.equal(await text(), before)
        assert.equal(await page.locator('.cm-content').getByText(during, { exact: false }).count(), 1)
      }
      await page.keyboard.insertText(after)
      await save(before + during + after)
      await count(0)
    }
    await button(page, '关闭窗口').click()
    if (phase === 'recover') await button(page, '不保存').click()
  }
  await waitUntilExit(child)
  assert.deepEqual(results.errors, [])
  console.log('Verified', phase, version)
} catch (error) {
  await page.screenshot({ path: join(home, phase + '-failure.png'), timeout: 2000 }).catch(() => {})
  throw error
} finally {
  if (child.exitCode === null && !child.signalCode) child.kill()
  await writeFile(join(home, phase + '.json'), JSON.stringify(results, null, 2))
}
