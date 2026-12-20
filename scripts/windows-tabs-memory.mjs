// Exercise tab eviction with real CRLF files and a pending redo in each tab.
import { writeFile, readFile } from 'node:fs/promises'
import { strict as assert } from 'node:assert'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { connectApp } from './raw-session.mjs'
import { home, results, waitUntilExit } from './desktop-test.mjs'
import { measure } from './endurance-kit.mjs'

const total = 24
const files = Array.from({ length: total }, (_, i) => join(home, 'chapter-' + i + '.md'))
const section = '## 旅途\n\n湖畔 **春日** 清风 *归航* [章节](#旅途) ' + '文字'.repeat(18) + '\n\n'
const original = (i) => '# 文稿 ' + i + '\n\n' + section.repeat(1200) + '文末'
const bytes = (s) => Buffer.from('\ufeff' + s.replaceAll('\n', '\r\n'))
for (const [i, file] of files.entries()) await writeFile(file, bytes(original(i)))

const app = await connectApp(...files)
const { key, evaluate, send, child } = app
const until = async (expression) => {
  const end = Date.now() + 20000
  while (Date.now() < end) {
    if (await evaluate(expression)) return
    await wait(25)
  }
  throw Error('Waiting for ' + expression)
}
const sample = async (label) => measure(app, label, child.pid)
const visit = async (i) => {
  await evaluate("document.querySelectorAll('.tab')[" + i + '].click()')
  await until("document.querySelector('.tab.current')?.textContent.includes('chapter-" + i + ".md')")
  await evaluate("document.querySelector('.cm-content').focus()")
}
try {
  await until("document.querySelectorAll('.tab').length===" + total)
  await sample('opened')
  for (let pass = 0; pass < 2; pass++) {
    for (const [i, file] of files.entries()) {
      await visit(i)
      if (!pass) {
        await key('End', 'End', 35)
        await send('Input.insertText', { text: '【' + i + '】' })
        await key('z', 'KeyZ', 90)
        await until("document.querySelector('#state').textContent==='已保存'")
      } else {
        await key('y', 'KeyY', 89)
        await until("document.querySelector('#state').textContent==='未保存'")
        await send('Input.insertText', { text: '。' })
        await key('s', 'KeyS', 83)
        await until("document.querySelector('#state').textContent==='已保存'")
        assert.deepEqual(await readFile(file), bytes(original(i) + '【' + i + '】。'))
        results.verified++
      }
      results.rounds++
      if (i === 11 || i === 23) await sample((pass ? 'redo' : 'undo') + ' ' + (i + 1))
    }
    await send('HeapProfiler.collectGarbage')
    await sample('post-GC ' + pass)
  }
  await evaluate("document.querySelector('[aria-label=关闭窗口]').click()")
  await waitUntilExit(child)
  results.passed = true
  console.log('Verified', results.verified, 'restored documents')
} finally {
  app.dispose()
  await writeFile(join(home, 'tabs-memory.json'), JSON.stringify(results, null, 2))
}
