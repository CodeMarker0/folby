// Private CDP helper for the portable test binary. No Network domain
// or inspector sessions are enabled unless the test specifically asks.
import { exe, home } from './desktop-test.mjs'
import { startWebView } from './desktop-launch.mjs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

export async function connectApp(...files) {
  const { child, target } = await startWebView(
    { exe, home, data: join(home, 'FolbyData'), language: 'zh-CN' },
    files,
  )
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
  try {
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
    async function until(expression, timeout = 20000) {
      const end = Date.now() + timeout
      while (!(await evaluate(expression))) {
        if (Date.now() >= end || child.exitCode !== null)
          throw Error('Timeout waiting for ' + expression)
        await wait(24)
      }
    }
    await until("document.documentElement?.dataset.ready==='true'", 30000)

    const key = async (key, code, vk, modifiers = 2) => {
      for (const type of ['rawKeyDown', 'keyUp'])
        await send('Input.dispatchKeyEvent', { type, modifiers, key, code, windowsVirtualKeyCode: vk })
    }

    const ctrl = (letter, modifiers = 2) =>
      key(
        letter.toLowerCase(),
        'Key' + letter.toUpperCase(),
        letter.toUpperCase().charCodeAt(0),
        modifiers,
      )
    const insert = (text) => send('Input.insertText', { text })
    return { send, evaluate, until, key, ctrl, insert, child, dispose }
  } catch (e) {
    dispose()
    throw e
  }
}
