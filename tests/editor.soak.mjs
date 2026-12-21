#!/usr/bin/env node
/**
 * Optional randomized editor soak for Chromium. Run after npm ci with a
 * local Chrome installation or npx playwright install chromium. This uses
 * synthetic text, an isolated page and CDP composition events. It cannot
 * validate a system IME candidate window or the desktop file-writing path.
 *
 * node tests/editor.soak.mjs --duration 3600 --seed 1181 --channel chrome
 *
 * The report is written as JSON lines under .dev/ime/. Samples describe
 * the page heap after collection. See editor-soak.md for interpretation.
 */
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'

const { values } = parseArgs({
  options: {
    duration: { type: 'string', default: '60' },
    seed: { type: 'string', default: '1181' },
    channel: { type: 'string', default: 'chrome' },
    port: { type: 'string', default: '15302' },
    'reuse-server': { type: 'boolean' },
    help: { type: 'boolean' },
  },
})
if (values.help) {
  console.log(
    [
      'node tests/editor.soak.mjs [options]',
      '--duration SEC    minimum seconds, finishing the current iteration (default 60)',
      '--seed N          deterministic unsigned 32-bit seed (default 1181)',
      '--channel NAME    chrome, msedge or chromium (default chrome)',
      '--port N          local Vite port (default 15302)',
      '--reuse-server    use an already running Vite on 127.0.0.1 at this port',
      '--help            print available options',
    ].join('\n'),
  )
  process.exit(0)
}
function number(name, min, max) {
  const n = Number(values[name])
  if (!Number.isInteger(n) || n < min || n > max) throw Error('Invalid --' + name)
  return n
}
const duration = number('duration', 1, 86400)
const seed = number('seed', 0, 0xffffffff)
const port = number('port', 1, 65535)
const channel = values.channel
if (!['chrome', 'msedge', 'chromium'].includes(channel)) throw Error('Invalid --channel')
const origin = 'http://127.0.0.1:' + port
const root = fileURLToPath(new URL('..', import.meta.url))
process.chdir(root)
fs.mkdirSync('.dev/ime', { recursive: true })
const file = '.dev/ime/soak-' + Date.now() + '-' + process.pid + '.jsonl'
const log = (x) => fs.appendFileSync(file, JSON.stringify({ time: Date.now(), ...x }) + '\n')
console.log('Writing ' + file)
let server, browser
try {
  if (!values['reuse-server']) {
    server = await createServer({
      root,
      configFile: false,
      cacheDir: '.dev/ime/soak-vite',
      logLevel: 'error',
      clearScreen: false,
      server: { host: '127.0.0.1', port, strictPort: true, hmr: false, watch: null },
    })
    await server.listen()
  }
  browser = await chromium.launch({ channel: channel === 'chromium' ? undefined : channel })
  await exercise(browser)
} finally {
  await browser?.close()
  await server?.close()
}

async function exercise(browser) {
  const page = await browser.newPage({ viewport: { width: 1232, height: 810 } })
  page.setDefaultTimeout(10000)
  const cdp = await page.context().newCDPSession(page)
  const run = (fn, arg) => page.evaluate(fn, arg)
  const wait = (ms) => page.waitForTimeout(ms)
  const press = (key) => page.keyboard.press(key)
  const compose = (text) =>
    cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
  const commit = (text) => cdp.send('Input.insertText', { text })
  async function start() {
    const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
 <link rel="icon" href="data:,">
 <script type="module" src="/@vite/client"></script>
 <style>
 html,body,#editor{height:100%;margin:0}
 :root{--paper-width:720px;--font-size:17px;--line-height:1.85;--font-body:system-ui;
 --font-heading:system-ui;--font-mono:monospace;--text:#252525;--accent:#d65c3b;
 --border:#ddd;--muted:#888;--faint:#aaa;--bg:#fff;--hover:#eee;
 --accent-soft:#fef0e0;--selection:#f7ddd5}
 </style><body><div id="editor"></div></body></html>`
    await page.goto(origin + '/src/editor/editor.css?direct')
    await page.setContent(html)
    await run(async () => {
      const { MarkdownEditor } = await import('/src/editor/index.ts')
      window.ed = new MarkdownEditor(document.querySelector('#editor'))
      ed.focus()
      window.tick = (ms = 0) =>
        ms ? new Promise((r) => setTimeout(r, ms)) : new Promise(requestAnimationFrame)
    })
    await wait(120)
  }
  const counters = {}
  let fails = 0,
    at = 'start'
  const count = (k, d = 1) => (counters[k] = (counters[k] || 0) + d)
  const record = (reason, info) => {
    if (fails++ < 80) log({ at, reason: String(reason).slice(0, 2000), info })
  }
  page.on('pageerror', (e) => record(e.stack))
  page.on('console', (m) => {
    if (m.type() === 'error') record(m.text())
  })
  page.context().on('request', (request) => {
    if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== origin)
      record('external', request.url())
  })
  page.on('worker', (w) => {
    count('worker')
    count('alive')
    w.on('close', () => count('alive', -1))
  })
  const processKey = (code, type) =>
    cdp.send('Input.dispatchKeyEvent', { type, code, key: 'Process', windowsVirtualKeyCode: 229 })
  // Keep randomness outside the page. Recorded PRNG states can reproduce
  // the exact next selection regardless of frame and worker scheduling.
  let s = seed
  const rand = (n) => {
    s = (s * 1664525 + 1013904223) >>> 0
    return Math.floor((s / 4294967296) * n)
  }
  const pick = (a) => a[rand(a.length)]
  const parts = [
    '# 前言',
    '## 书写',
    '一 **粗体** 二*斜体*三、_e_。',
    '1. 列表\n2. 元素',
    '- [x] 清单\n- [ ] 项目',
    '😀🇨🇳👩‍🎓甲é乙🌿',
    '[链接](https://folby.invalid)与 ==记号== 。',
    '> 前一行\n> 下一行',
    '---',
    '![](路径/山.png)',
    '```js\nconst a = 2;\n```',
    '$$x^2$$',
    '$$\nx^2\n$$',
    '$x+y$',
    '| 文 | 字 |\n| :--- | ---: |\n| 一 | 二 |',
    '  | 文 | 字 |\n  | --- | --- |\n  | 一 | 二 |',
    '   $$\n   x^2\n   $$',
    '---\ntitle: 示例\n---',
    '~~~mermaid\nflowchart LR\n A[启]-->B[止]\n~~~',
    '  ~~~mmd\npie\n   "西" : 2\n  ~~~',
    '',
    '',
    '  \n',
    'A\tB',
    '    代码内容',
  ]
  const candidates = [
    '你好，世界！',
    '中文！',
    '𠮷野家',
    '2026年12月',
    '“标点”😊',
    '半角,.',
    '日本語',
    '％，。',
    '编写……',
    '《Folby》',
  ]
  const clusters = new Intl.Segmenter('zh', { granularity: 'grapheme' })
  const safe = (t, i) => {
    const part = clusters.segment(t).containing(i)
    return !part || part.index === i ? i : part.index + part.segment.length
  }
  const makeDoc = () =>
    Array.from({ length: rand(6) + 1 }, () => pick(parts)).join(pick(['\n\n', '\n\n', '\n']))
  let epochStart = Date.now()
  async function boot() {
    await page.routeWebSocket(/^ws:\/\/127\.0\.0\.1:/, () => {})
    await page.route('**/favicon.ico', (route) => route.fulfill({ status: 204 }))
    await start()
    await run(async () => {
      window.diagrams = await import('/src/diagrams/index.ts')
      window.locale = (await import('/src/i18n.ts')).setLocale
      window.liveURLs = new Set()
      const create = URL.createObjectURL.bind(URL),
        revoke = URL.revokeObjectURL.bind(URL)
      URL.createObjectURL = (blob) => {
        const url = create(blob)
        if (blob.type === 'image/svg+xml') liveURLs.add(url)
        return url
      }
      URL.revokeObjectURL = (url) => {
        liveURLs.delete(url)
        revoke(url)
      }
      // Reconstruct the document from the same incremental callback used
      // by the shell. Every check compares that result, CodeMirror's tree,
      // the editor's string cache and an independent expected string.
      window.reset = () => {
        window.prev = ed.view.state.doc
        window.total = 0
        window.fault = null
        ed.configure({
          onChange(text, changes) {
            if (!changes || changes.length !== prev.length) {
              window.fault = 'delta baseline'
              return
            }
            window.prev = changes.apply(prev)
            if (prev.toString() !== text || !prev.eq(ed.view.state.doc)) window.fault = 'delta result'
            window.total++
          },
        })
      }
      window.match = (expected, count) => {
        if (
          !window.fault &&
          ed.text === expected &&
          ed.text === ed.view.state.doc.toString() &&
          prev.toString() === ed.text &&
          !ed.composing &&
          total === count
        )
          return
        const actual = ed.text
        let i = 0
        while (i < Math.max(actual.length, expected.length) && actual[i] === expected[i]) i++
        throw Error(
          JSON.stringify({
            fault: window.fault,
            composing: ed.composing,
            count,
            total,
            i,
            expected: expected.slice(Math.max(0, i - 15), i + 35),
            actual: actual.slice(Math.max(0, i - 15), i + 35),
            delta: prev.toString() === ed.text,
            model: actual === ed.view.state.doc.toString(),
            active: document.activeElement.tagName,
            range: [ed.selection.from, ed.selection.to],
          }),
        )
      }
      window.setup = (text, source, a, b) => {
        ed.setText(text)
        ed.configure({ source })
        ed.goTo(a, b)
        reset()
        window.original = ed.text
        window.from = Math.min(a, b)
        window.to = Math.max(a, b)
      }
      window.outcome = (middle, mode) => {
        if (mode === 'swap') {
          const snap = ed.snapshot()
          ed.setText('另一页')
          ed.restore(snap)
          ed.focus()
        } else if (mode === 'source') {
          ed.configure({ source: !ed.view.dom.classList.contains('qy-source') })
        } else if (mode === 'finish') ed.finishComposition()
        else if (mode === 'blur') {
          ed.view.contentDOM.blur()
          ed.focus()
        }
        window.changed =
          mode === 'cancel' ? original : original.slice(0, from) + middle + original.slice(to)
      }
    })
  }
  async function check(mode, middle, skipAdjacent = false) {
    const cancelled = mode === 'cancel'
    await run(([middle, mode]) => outcome(middle, mode), [middle, mode])
    await run((n) => match(changed, n), cancelled ? 0 : 1)
    count('matched')
    await press('Control+z')
    await run((n) => match(original, n), cancelled ? 0 : 2)
    count('undo')
    await press(pick(['Control+Shift+z', 'Control+y']))
    await run((n) => match(changed, n), cancelled ? 0 : 3)
    count('redo')
    if (!skipAdjacent && mode === 'commit' && rand(3) === 0) {
      await commit('好')
      await run(() => {
        const cursor = to + changed.length - original.length
        match(changed.slice(0, cursor) + '好' + changed.slice(cursor), 4)
      })
      count('adjacent')
    }
  }
  async function input(mode, middle) {
    // A real IME consumes the physical key and forwards a Process key.
    // Sending the literal Backspace here would request a genuine deletion.
    const key = pick(['Backspace', 'Enter', 'Space', 'Escape', 'KeyA', 'Digit1', 'Digit2'])
    await compose('x')
    await compose('xi')
    await processKey('Backspace', 'rawKeyDown')
    await compose('x')
    await processKey('Backspace', 'keyUp')
    await compose('xie zuo')
    const good = await run(() => ed.composing && total === 0)
    if (!good) throw Error('early change or missing preedit')
    const hotkey =
      rand(4) === 0 ? pick(['Control+b', 'Control+Shift+z', 'Control+y', 'Control+z']) : null
    if (hotkey) {
      await press(hotkey)
      const pending = await run(() => ed.composing && total === 0)
      if (!pending) throw Error('preedit disrupted by ' + hotkey)
    }
    await processKey(key, 'rawKeyDown')
    if (mode === 'commit') await commit(middle)
    else if (mode === 'cancel') await compose('')
    else await compose(middle)
    await processKey(key, 'keyUp')
    count('ime')
    count(mode)
  }
  async function short(i) {
    const doc = makeDoc()
    const a = safe(doc, pick([0, doc.length, rand(doc.length + 1), rand(doc.length + 1)]))
    const b = safe(doc, pick([a, a, rand(doc.length + 1), rand(doc.length + 1), 0, doc.length]))
    const mode = pick([
      'commit',
      'commit',
      'commit',
      'cancel',
      'cancel',
      'blur',
      'finish',
      'source',
      'swap',
    ])
    const source = rand(5) === 0,
      middle = pick(candidates)
    const meta = { i, doc, a, b, mode, source, middle }
    try {
      await run((args) => setup(...args), [doc, source, a, b])
      await input(mode, middle)
      await check(mode, middle)
      count('short')
    } catch (e) {
      record(e.message, meta)
      await run(() => ed.finishComposition())
    }
  }
  async function cell(i) {
    const variations = [
      '| 词语 | 内容 |',
      '|词语|内容|',
      '词语 | 内容',
      '   | 词语 | 内容 |',
      '|词语 |内容|',
    ]
    const row = pick(variations)
    const doc = '前言\n\n| 甲 | 乙 |\n| :--- | ---: |\n' + row + '\n\n尾声'
    const a = rand(3),
      b = a + rand(3 - a)
    const mode = pick(['commit', 'commit', 'commit', 'cancel', 'cancel', 'finish', 'source', 'swap'])
    const middle = pick([...candidates, '甲|乙'])
    const meta = { i, doc, a, b, mode, middle }
    try {
      await run(
        ([doc, a, b]) => {
          setup(doc, false, doc.indexOf('词语') + a, doc.indexOf('词语') + b)
          ed.goTo(0)
          const el = document.querySelector('.qy-table td')
          if (!el) throw Error('missing cell')
          el.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true }))
          document.activeElement.setSelectionRange(a, b)
        },
        [doc, a, b],
      )
      await input(mode, middle)
      await check(mode, middle.replace('|', '\\|'), true)
      count('cell')
    } catch (e) {
      record(e.message, meta)
      await run(() => ed.finishComposition())
    }
  }

  async function long(i) {
    // Keep large generated manuscripts inside the page. Alternate immediate
    // input with a two-frame delay to exercise different viewport timings.
    const kind = i % 5
    const source = rand(4) === 0
    const length = await run(
      ([kind, source]) => {
        const block = [
          '## 山间\n\n第一段 **粗体**。\n\n- [ ] 任务\n\n```js\nconst x = 1\n```\n\n| 甲 | 乙 |\n|---|---|\n| 一 | 二 |\n\n正文 [链接][ref]。\n\n',
          'const x = "巨大的代码块";\n',
          '| 词语 | 内容 |\n',
          '东风夜放花千树，更吹落星如雨。',
          '标题前 **山海**。\n\n# 标题\n\n',
        ]
        const doc =
          ['', '```js\n', '| 甲 | 乙 |\n|---|---|\n', '', ''][kind] +
          block[kind].repeat([2000, 18000, 14000, 12500, 15000][kind]) +
          ['[ref]: https://example.invalid', '```', '', '', ''][kind]
        setup(doc, source, 0, 0)
        return doc.length
      },
      [kind, source],
    )
    count('longDocs')
    for (let n = 0; n < 9; n++) {
      const a =
        kind === 3 && n >= 2 && n <= 6
          ? [166532, 123123, 8192, 159153, 16719][n - 2]
          : [0, length, Math.floor(length / 2), rand(length + 1)][n % 4]
      const b = pick([
        a,
        a,
        Math.min(length, a + rand(Math.min(length - a + 1, 90))),
        n === 8 ? length : Math.max(0, a - 3),
      ])
      const mode = pick(['commit', 'commit', 'cancel', 'cancel', 'finish', 'swap', 'source'])
      const middle = pick(candidates)
      const meta = { i, n, kind, source, length, a, b, mode, middle }
      try {
        await run(
          async ([a, b, source, n]) => {
            ed.setText(original)
            if (source !== ed.view.dom.classList.contains('qy-source')) ed.configure({ source })
            ed.goTo(a, b)
            window.from = Math.min(a, b)
            window.to = Math.max(a, b)
            reset()
            if (n % 2) {
              await tick()
              await tick()
            }
          },
          [a, b, source, n],
        )
        await input(mode, middle)
        await check(mode, middle, true)
        count('long')
      } catch (e) {
        record(e.message, meta)
        await run(() => ed.finishComposition())
      }
      await wait(180)
    }
  }
  async function graphs(i) {
    try {
      const result = await run(async (index) => {
        const assert = (valid, reason) => {
          if (!valid) throw Error(reason)
        }
        const graph = (n) => 'flowchart LR\n A[开始' + index + '_' + n + ']-->B[结束]'
        const md = (n) => '引言\n\n~~~mermaid\n' + graph(n) + '\n~~~\n\n结语'
        ed.configure({ source: false })
        const root = ed.view.dom
        // Interrupt work before and after the widget's drawing microtask.
        for (let n = 0; n < 8; n++) {
          ed.setText(md(n))
          if (n % 2) await Promise.resolve()
          ed.configure({ source: true })
          ed.configure({ source: false })
          locale(['zh-CN', 'en', 'ja'][n % 3])
          ed.configure({})
          ed.setText('空')
          assert(liveURLs.size === 0, 'unreleased blob ' + liveURLs.size)
        }
        const promises = []
        for (let n = 0; n < 55; n++) {
          const c = new AbortController()
          const p = diagrams.renderDiagram(graph('Q' + n), { signal: c.signal }).then(
            () => 1,
            (e) => (e.name === 'AbortError' ? -1 : e.code === 'limit' ? -2 : -3),
          )
          promises.push(p)
          if (n % 6 === 0) c.abort()
        }
        if (index % 4 === 0) diagrams.clearDiagramCache()
        const values = await Promise.all(promises)
        assert(!values.includes(-3), 'unexpected failed graph ' + values.join(','))
        const count = values.filter((x) => x === 1).length
        assert(count === (index % 4 === 0 ? 0 : 45), 'unexpected completed render count ' + count)
        for (let n = 0; n < 4; n++) {
          document.documentElement.dataset.theme = n % 2 ? 'dark' : 'light'
          ed.setText(md('Z' + n))
          let ready = false
          for (let j = 0; j < 180; j++) {
            const status = root.querySelector('.qy-diagram')?.dataset.status
            if (status === 'ready') {
              ready = true
              break
            }
            if (status === 'error') throw Error('recover graph ' + root.innerText)
            await tick(35)
          }
          assert(ready, 'missing graph')
          const img = root.querySelector('.qy-diagram img')
          assert(img?.naturalWidth > 0 && liveURLs.size === 1, 'decode or URL count ' + liveURLs.size)
          root.querySelector('.qy-diagram-enlarge').click()
          const dialog = root.querySelector('dialog')
          assert(dialog?.open, 'missing zoom')
          for (const key of ['+', '-', '0']) dialog.dispatchEvent(new KeyboardEvent('keydown', { key }))
          if (n % 2) dialog.close()
          ed.setText('空')
          for (let i = 0; i < 10 && root.querySelector('dialog'); i++) await tick(30)
          assert(
            !root.querySelector('dialog') && liveURLs.size === 0,
            'leaked dialog or URL ' + liveURLs.size,
          )
        }
        diagrams.clearDiagramCache()
        return count
      }, i)
      count('graphs', result + 4)
      count('zoom', 4)
      count('tickets', 55)
    } catch (e) {
      record(e.stack, { i })
    }
  }
  async function history(i) {
    // Programmatic edits use separate history groups. Keep a byte-for-byte
    // checkpoint for all 60 states, then walk the complete stack both ways.
    const doc = makeDoc()
    try {
      const edits = await run(
        async ([doc, stamp]) => {
          setup(doc, false, 0, 0)
          const checkpoints = [doc]
          for (let n = 0; n < 60; n++) {
            const old = ed.text
            const a = (n * 793 + stamp * 71) % (old.length + 1)
            const b = Math.min(old.length, a + (n % 4))
            const text =
              ['你好', '🌱', '文字，。', '\n', '|甲|乙|', '~~~', '``', '**', '$$', ' '][
                (n + stamp) % 10
              ] + n
            const next = old.slice(0, a) + text + old.slice(b)
            ed.view.dispatch({
              changes: { from: a, to: b, insert: text },
              selection: { anchor: a + text.length },
              userEvent: 'input.stress',
            })
            match(next, n + 1)
            checkpoints.push(next)
            if (n % 8 === 0) {
              const page = ed.snapshot()
              ed.setText('其他')
              ed.restore(page)
            }
            if (n % 7 === 0) ed.configure({ source: n % 2 === 0, focusMode: n % 3 === 0 })
            if (n % 10 === 0) await tick()
          }
          for (let n = 59; n >= 0; n--) {
            if (!ed.command('undo')) throw Error('missing undo ' + n)
            match(checkpoints[n], 120 - n)
            if (n % 10 === 0) await tick()
          }
          for (let n = 1; n <= 60; n++) {
            if (!ed.command('redo')) throw Error('missing redo ' + n)
            match(checkpoints[n], 120 + n)
            if (n % 10 === 0) await tick()
          }
          ed.configure({ focusMode: false })
          return 60
        },
        [doc, i],
      )
      count('histories', edits)
      count('undo', edits)
      count('redo', edits)
    } catch (e) {
      record(e.stack, { doc, i })
    }
  }
  async function metrics(i) {
    await run(() => {
      ed.setText('空')
      reset()
      window.original = ''
      window.changed = ''
      diagrams.clearDiagramCache()
    })
    await wait(220)
    await cdp.send('HeapProfiler.collectGarbage')
    const heap = await cdp.send('Runtime.getHeapUsage')
    const dom = await cdp.send('Memory.getDOMCounters')
    const live = await run(() => liveURLs.size)
    if (live || counters.alive) record('resources left after cleanup', { live, workers: counters.alive })
    const elapsed = Math.round((Date.now() - epochStart) / 1000)
    log({ i, elapsed, state: s, counters, fails, live, heap, dom })
    if (i % 5 === 0) console.log(elapsed + 's', counters.ime + ' IME sequences', fails + ' failures')
  }
  try {
    await boot()
    epochStart = Date.now()
    log({ browser: browser.version(), duration, seed, port, channel })
    for (let i = 0; Date.now() - epochStart < duration * 1000; i++) {
      at = 'short'
      for (let j = 0; j < 48; j++) {
        await short(i * 48 + j)
        await wait(150)
      }
      at = 'cell'
      for (let j = 0; j < 13; j++) {
        await cell(i * 13 + j)
        await wait(200)
      }
      at = 'history'
      await history(i)
      at = 'long'
      await long(i)
      at = 'graphs'
      await graphs(i)
      at = 'metrics'
      await metrics(i)
      if (fails > 100) break
    }
  } catch (error) {
    record(error.stack)
    throw error
  } finally {
    const final = { final: true, elapsed: Math.round((Date.now() - epochStart) / 1000), counters, fails }
    log(final)
    console.log(final)
    if (fails) process.exitCode = 1
  }
}
