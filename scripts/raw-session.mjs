// Private CDP helper for the portable test binary. No Network domain
// or inspector sessions are enabled unless the test specifically asks.
import { exe, home } from './desktop-test.mjs'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import net from 'node:net'
export async function connectApp(...files) {
  const portServer = net.createServer()
  await new Promise((resolve) => portServer.listen(0, '127.0.0.1', resolve))
  const port = portServer.address().port
  await new Promise((resolve) => portServer.close(resolve))

  const data = join(home, 'FolbyData')
  await mkdir(data, { recursive: true })
  await writeFile(join(data, 'settings.json'), JSON.stringify({ language: 'zh-CN' }), {
    flag: 'wx',
  }).catch((e) => {
    if (e.code !== 'EEXIST') throw e
  })

  const child = spawn(exe, files, {
    cwd: home,
    windowsHide: true,
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        '--remote-debugging-port=' + port + ' --remote-debugging-address=127.0.0.1',
      WEBVIEW2_USER_DATA_FOLDER: join(home, 'profile'),
    },
  })
  let ws,
    sequence = 0
  const listeners = new Map()
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence
      const timer = setTimeout(() => {
        listeners.delete(id)
        reject(Error('Timeout ' + method))
      }, 15000)
      listeners.set(id, (data) => {
        clearTimeout(timer)
        if (data.error) reject(Error(data.error.message))
        else resolve(data.result)
      })
      ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async function evaluate(expression) {
    const reply = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (reply.exceptionDetails)
      throw Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text)
    return reply.result.value
  }

  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    if (ws?.readyState === WebSocket.OPEN) ws.close()
    if (child.exitCode === null) child.kill()
  }
  process.once('exit', dispose)
  child.once('exit', () => process.off('exit', dispose))
  try {
    let target
    for (let i = 0; i < 300 && !target; i++) {
      if (child.exitCode !== null) throw Error('Test process already closed')
      try {
        const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()
        target = list.find((p) => p.type === 'page' && p.url.startsWith('http://tauri.localhost'))
      } catch {}
      if (!target) await wait(80)
    }
    if (!target) throw Error('No app target')
    ws = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((resolve, reject) => {
      ws.onopen = resolve
      ws.onerror = reject
    })
    ws.onmessage = ({ data }) => {
      const msg = JSON.parse(data)
      const callback = listeners.get(msg.id)
      if (callback) {
        listeners.delete(msg.id)
        callback(msg)
      }
    }
    const end = Date.now() + 30000
    while (!(await evaluate("document.documentElement?.dataset.ready==='true'"))) {
      if (Date.now() > end || child.exitCode !== null) throw Error('Application did not become ready')
      await wait(80)
    }

    const key = async (key, code, vk, modifiers = 2) => {
      for (const type of ['rawKeyDown', 'keyUp'])
        await send('Input.dispatchKeyEvent', { type, modifiers, key, code, windowsVirtualKeyCode: vk })
    }

    return { send, evaluate, key, child, dispose }
  } catch (e) {
    dispose()
    throw e
  }
}
