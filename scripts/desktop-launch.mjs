import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'
import net from 'node:net'

export async function startWebView(
  { exe, home, data, language = process.env.FOLBY_TEST_LANGUAGE || 'zh-CN' },
  args,
) {
  await mkdir(data, { recursive: true })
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
  try {
    for (let n = 0; n < 300; n++) {
      if (child.exitCode !== null) throw Error('App exited ' + child.exitCode)
      const list = await fetch(origin + '/json/list')
        .then((r) => r.json())
        .catch(() => [])
      const target = list.find((p) => p.type === 'page' && /^https?:\/\/tauri\.localhost\//.test(p.url))
      if (target) return { child, origin, start, target }
      await wait(80)
    }
    throw Error('No Folby WebView2 page')
  } catch (error) {
    finish()
    throw error
  }
}

async function launchDesktop(options, ...args) {
  const { results } = options
  const { child, origin, start } = await startWebView(options, args)
  const discoverMs = Date.now() - start
  let browser, page
  try {
    browser = await chromium.connectOverCDP(origin, { timeout: 8000 })
    const attachMs = Date.now() - start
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
        performance.getEntriesByName('folby-ready')[0]?.startTime ?? performance.now(),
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

export { launchDesktop, waitUntilExit, invoke, button }
