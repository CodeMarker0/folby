// Pass the isolated bin directory printed by scripts/windows-qa.ps1.
import { strict as assert } from 'node:assert'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect } from '@playwright/test'

if (!process.argv[2]) throw Error('Expected the isolated QA build directory')
const { home, exe, launch, results, record, waitUntilExit, invoke } = await import('./desktop-test.mjs')
assert((await readFile(exe)).includes('studio.folby.writer.qa'), 'Use a QA build only')
const data = join(home, 'FolbyData')
await mkdir(data)
await writeFile(join(data, 'settings.json'), JSON.stringify({ language: 'zh-CN', autoUpdate: false }))
const state = join(data, 'window.json')
const saved = async () => JSON.parse(await readFile(state, 'utf8'))
const fixture = join(home, '窗口位置.md')
await writeFile(fixture, '# Window geometry\n')

async function trial(check) {
  const { browser, child, page } = await launch(fixture)
  const window = (command, value) => invoke(page, 'plugin:window|' + command, { label: 'main', value })
  try {
    await expect.poll(() => window('is_visible')).toBe(true)
    await check(window)
    await window('close')
    await waitUntilExit(child)
    assert.deepEqual(results.errors, [])
  } finally {
    if (child.exitCode === null) child.kill()
    await browser.close().catch(() => {})
  }
}

const bounds = async (win) => ({ ...(await win('outer_position')), ...(await win('inner_size')) })
let normal
async function checkNormal(win) {
  await expect.poll(() => win('is_maximized')).toBe(false)
  await expect.poll(() => win('is_minimized')).toBe(false)
  await expect.poll(() => win('is_fullscreen')).toBe(false)
  await expect.poll(() => bounds(win)).toEqual(normal)
}

await writeFile(state, '{')
await trial(async (win) => {
  const { workArea, scaleFactor } = await win('current_monitor')
  const logical = {
    width: Math.max(660, Math.min(816, Math.floor(workArea.size.width / scaleFactor) - 40)),
    height: Math.max(460, Math.min(538, Math.floor(workArea.size.height / scaleFactor) - 60)),
  }
  await win('set_size', { Logical: logical })
  await win('center')
  normal = await bounds(win)
  assert(Math.abs(normal.width - logical.width * scaleFactor) <= 1)
  assert(Math.abs(normal.height - logical.height * scaleFactor) <= 1)
})
const initial = await saved()
assert(!initial.maximized)
record('Corrupt state was ignored and replaced with valid normal bounds')

await trial(async (win) => {
  await checkNormal(win)
  await win('maximize')
  await expect.poll(() => win('is_maximized')).toBe(true)
})
assert.deepEqual(await saved(), { ...initial, maximized: true })
await trial(async (win) => {
  await expect.poll(() => win('is_maximized')).toBe(true)
  await win('unmaximize')
  await checkNormal(win)
  await win('minimize')
  await expect.poll(() => win('is_minimized')).toBe(true)
})
assert.deepEqual(await saved(), initial)
record('Maximized and minimized restarts preserve the normal restore rectangle')

await trial(async (win) => {
  await checkNormal(win)
  await win('set_fullscreen', true)
  await expect.poll(() => win('is_fullscreen')).toBe(true)
})
assert.deepEqual(await saved(), initial)
record('Temporary fullscreen was not persisted')

await writeFile(
  state,
  JSON.stringify({
    ...initial,
    display: { name: 'Missing monitor', origin: [-10000, 0] },
    x: 4096,
    y: -8192,
  }),
)
await trial(async (win) => {
  const { workArea } = await win('current_monitor')
  const size = await win('outer_size')
  const pos = await win('outer_position')
  for (const [axis, extent] of [
    ['x', 'width'],
    ['y', 'height'],
  ]) {
    const centered = workArea.position[axis] + Math.max(0, (workArea.size[extent] - size[extent]) / 2)
    assert(Math.abs(pos[axis] - centered) <= 2, 'Window should be centered on the available display')
  }
})
record('A disconnected monitor falls back to a reachable window')
