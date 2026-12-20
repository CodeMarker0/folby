// Runs a disposable copy of the release binary with its own data and WebView2 profile.
import { spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { mkdir, mkdtemp, writeFile, copyFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'
import net from 'node:net'

const build = resolve(process.argv[2] || 'src-tauri/target/release')
await mkdir('.dev', { recursive: true })
const home = await mkdtemp(resolve('.dev/native-'))
console.log('Sandbox', home)
const exe = join(home, 'Folby.exe')
try {
  await copyFile(join(build, 'Folby.exe'), exe)
} catch (error) {
  if (error.code !== 'ENOENT') throw error
  await copyFile(join(build, 'qiye.exe'), exe)
}
await copyFile(join(build, 'WebView2Loader.dll'), join(home, 'WebView2Loader.dll')).catch(() => {})
await writeFile(join(home, 'Folby.portable'), '')
const root = join(home, 'QiyeData', '栖页手记')
const documentPath = join(root, '湖上清晨.md')
const results = { runs: [], checks: [], errors: [] }
const record = (message) => {
  console.log(message)
  results.checks.push(message)
}

async function launch(...args) {
  const data = join(home, 'QiyeData')
  await mkdir(data, { recursive: true })
  const language = process.env.FOLBY_TEST_LANGUAGE || 'zh-CN'
  if (language !== 'system')
    await writeFile(join(data, 'settings.json'), JSON.stringify({ language }), { flag: 'wx' }).catch(
      (error) => {
        if (error.code !== 'EEXIST') throw error
      },
    )
  const server = net.createServer()
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  await new Promise((r) => server.close(r))
  const origin = 'http://127.0.0.1:' + port
  const start = Date.now()
  const child = spawn(exe, args, {
    cwd: home,
    windowsHide: true,
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        '--remote-debugging-port=' + port + ' --remote-debugging-address=127.0.0.1',
      WEBVIEW2_USER_DATA_FOLDER: join(home, 'profile'),
    },
  })
  child.on('error', console.error)
  const finish = () => {
    if (child.exitCode === null) child.kill()
  }
  process.once('exit', finish)
  child.once('exit', () => process.off('exit', finish))
  let browser, page, discoverMs, attachMs
  try {
    for (let n = 0; n < 220; n++) {
      if (child.exitCode !== null) throw Error('App exited ' + child.exitCode)
      try {
        if ((await (await fetch(origin + '/json/list')).json()).length) break
      } catch {}
      await wait(80)
    }
    discoverMs = Date.now() - start
    browser = await chromium.connectOverCDP(origin, { timeout: 8000 })
    attachMs = Date.now() - start
    for (let n = 0; n < 70; n++) {
      page = browser
        .contexts()
        .flatMap((c) => c.pages())
        .at(0)
      if (page) break
      await wait(90)
    }
    if (!page) throw Error('WebView2 has no active page')
    page.setDefaultTimeout(15000)
    page.on('pageerror', (e) => {
      results.errors.push(String(e))
      console.warn(e)
    })
    page.on('console', (m) => {
      if (m.type() === 'error') {
        console.warn(m.text().slice(0, 290))
        results.errors.push(m.text().slice(0, 290))
      }
    })
    await page.waitForFunction(() => document.documentElement.dataset.ready === 'true')
    const timing = await page.evaluate(() => ({
      navigation: Math.round(
        performance.getEntriesByName('qiye-ready')[0]?.startTime ?? performance.now(),
      ),
      title: document.title,
      navigationStart: Math.round(performance.timeOrigin),
    }))
    const elapsed = Date.now() - start
    console.log('Launch', elapsed, 'ms incl. CDP', timing)
    results.runs.push({
      elapsed,
      discoverMs,
      attachMs,
      webviewStartMs: timing.navigationStart - start,
      ...timing,
    })
    return { page, browser, child, origin }
  } catch (e) {
    console.log(
      await page
        ?.evaluate(() => [location.href, document.body.innerText.slice(0, 350)])
        .catch(() => null),
    )
    child.kill()
    throw e
  }
}
const waitUntilExit = async (child) => {
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null || child.signalCode) return
    await wait(65)
  }
  throw Error('Window did not exit')
}
const invoke = (page, name, args = {}) =>
  page.evaluate(([name, args]) => window.__TAURI_INTERNALS__.invoke(name, args), [name, args])
const button = (page, name) => page.getByRole('button', { name, exact: true })

export { home, exe, root, documentPath, results, record, launch, waitUntilExit, invoke, button }
