// Run with an isolated Windows build, once with 0 and once with 9.
// node scripts/windows-ime-boundary.mjs path/to/bin 9
// CDP targets only the portable copy. No OS keystrokes or clipboard access.
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

const pinyin = 'zhongwenxiezuo'
const committed = '中文写作'
const interruption = Number(process.argv[3])
if (
  !process.argv[2] ||
  !Number.isInteger(interruption) ||
  interruption < 0 ||
  interruption >= pinyin.length
)
  throw Error('Usage: node scripts/windows-ime-boundary.mjs <isolated-build-directory> <0-9>')
// Reconstruct the long-session fixture just before zero-based round 1642.
// Do not copy a saved document, a test machine path or any personal text.
const paragraph = '在山与海之间，**松涛**从窗前掠过。In the afternoon, the river was calm.\n\n'
const initial =
  '# 测试 4\n\n' +
  Array.from({ length: 4670 }, (_, i) => '## 章节 ' + i + '\n\n' + paragraph.repeat(10)).join('') +
  '续写'
assert.equal(Buffer.byteLength(initial), 4_183_228)
let manuscript = initial
for (let i = 4; i < 1642; i += 6) manuscript += '（' + i + '）' + committed + '。'
const stamp = '（1642）'
const disk = '\ufeff' + manuscript.replaceAll('\n', '\r\n')
assert.equal(disk.length + stamp.length, 2_869_109)

// The driver makes a new portable sandbox.
const { home } = await import('./desktop-test.mjs')
const { connectApp } = await import('./raw-session.mjs')
const paths = ['第3篇 随笔.md', '第4篇 随笔.md'].map((name) => join(home, name))
await writeFile(paths[0], '# 测试 3\n\n上一份文稿')
await writeFile(paths[1], disk)
const report = {
  sectionCount: 4670,
  initialUtf8Bytes: Buffer.byteLength(initial),
  candidateUtf16OffsetOnDisk: disk.length + stamp.length,
  interruption,
  passed: false,
}
const app = await connectApp(...paths)
try {
  const { evaluate, key, send } = app
  const until = async (condition) => {
    for (let i = 0; i < 300; i++) {
      if (await evaluate(condition)) return
      await wait(30)
    }
    throw Error('Timed out: ' + condition)
  }
  const ctrl = (letter) =>
    key(letter, 'Key' + letter.toUpperCase(), letter.toUpperCase().charCodeAt(0), 2)
  const insert = (text) => send('Input.insertText', { text })
  const tail = () =>
    evaluate('document.querySelector(".cm-content").lastElementChild.textContent.slice(-38)')
  await until('document.querySelectorAll(".tab").length===2')
  for (const index of [0, 1]) {
    await evaluate('document.querySelectorAll(".tab")[' + index + '].click()')
    await until('document.querySelector(".tab.current").textContent.includes("第' + (3 + index) + '篇")')
  }
  await evaluate('document.querySelector(".cm-content").focus()')
  await key('End', 'End', 35)
  await until('document.hasFocus() && document.activeElement.matches(".cm-content")')
  await insert(stamp)
  assert((await tail()).endsWith(stamp))
  report.entry = await evaluate(
    'document.querySelector("script[type=module][src]")?.src.split("/").pop()',
  )
  await evaluate(`(() => {
    const body = document.querySelector('.cm-content')
    const events = window.imeBoundaryTrace = []
    for(const type of ['blur', 'focus', 'compositionstart', 'compositionend', 'input']) {
      window.addEventListener(type, event => {
        if(event.target !== body && event.target !== window) return
        if(type === 'input' && event.inputType !== 'insertCompositionText') return
        const data = event.data || ''
        events.push({
          type, target: event.target === window ? 'window' : 'editor',
          focused: document.hasFocus(), active: document.activeElement === body,
          trusted: event.isTrusted,
          data: 'zhongwenxiezuo'.startsWith(data) || data === '中文写作' ? data : '[other]'
        })
      }, true)
    }
  })()`)
  for (let j = 1; j <= pinyin.length; j++) {
    await send('Input.imeSetComposition', {
      text: pinyin.slice(0, j),
      selectionStart: j,
      selectionEnd: j,
    })
    if (j !== interruption) continue
    // A real window transition ends this preedit. Continue injecting the
    // original CDP sequence deliberately to expose the second composition.
    await evaluate('window.__TAURI_INTERNALS__.invoke("plugin:window|minimize",{label:"main"})')
    await until('!document.hasFocus() && window.imeBoundaryTrace.some(e=>e.type==="compositionend")')
    report.blurredSuffix = await tail()
    assert(report.blurredSuffix.endsWith(stamp + pinyin.slice(0, j)))
  }
  await insert(committed)
  report.trace = await evaluate('window.imeBoundaryTrace')
  const prefix = pinyin.slice(0, interruption)
  const ends = report.trace.filter((e) => e.type === 'compositionend').map((e) => e.data)
  const starts = report.trace.filter((e) => e.type === 'compositionstart').length
  const blurs = report.trace.filter(
    (e) => e.type === 'blur' && e.target === 'window' && e.trusted,
  ).length
  assert.equal(blurs, interruption ? 1 : 0)
  assert.deepEqual(ends, interruption ? [prefix, committed] : [committed])
  assert.equal(starts, ends.length)
  report.commitSuffix = await tail()
  assert(report.commitSuffix.endsWith(stamp + prefix + committed))
  await ctrl('z')
  report.undoSuffix = await tail()
  assert(report.undoSuffix.endsWith(stamp + prefix))
  await ctrl('y')
  assert.equal(await tail(), report.commitSuffix)
  await insert('。')
  await ctrl('s')
  await until('document.querySelector("#state").textContent==="已保存"')
  const actual = await readFile(paths[1])
  const expected = Buffer.from(disk + stamp + prefix + committed + '。')
  report.savedBytes = actual.length
  report.savedSha256 = createHash('sha256').update(actual).digest('hex')
  assert(actual.equals(expected), 'File bytes differ from the committed text')
  report.passed = true
  console.log(JSON.stringify({ interruption, starts, ends, blurs, sha256: report.savedSha256 }))
} finally {
  app.dispose()
  await writeFile(join(home, 'ime-boundary.json'), JSON.stringify(report, null, 2) + '\n')
}
