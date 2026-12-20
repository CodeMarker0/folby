import { expect, type Page, type TestInfo } from '@playwright/test'
import { writeFile } from 'node:fs/promises'

// Optional measurement, separate from correctness gates. Each case creates
// its source in the page, releases it, and measures a single active tab.
// The browser's JS heap does not include the native shell or GPU allocations.
const cases = ['paragraphs', 'headings', 'source', 'tables', 'fence', 'grid', 'single'] as const
type Sample = (typeof cases)[number]

async function load(page: Page, name: Sample) {
  return page.evaluate(async (name) => {
    const ed = window.testEditor
    ed.setText('')
    ed.configure({ source: name === 'source' })
    const generate = () => {
      switch (name) {
        case 'headings':
        case 'source':
          return '## 看向远方\n\n窗前的光，**一朵**云。\n\n'.repeat(16000)
        case 'paragraphs':
          return (
            '# 第十章\n\n' +
            (
              '在这里，有一只穿过山林的鸟，和一缕只有清晨才有的微光。'.repeat(10) +
              '这段有 **粗体** 与 _斜体_。\n\n'
            ).repeat(4500)
          )
        case 'tables':
          return (
            '## 标题\n\n读书笔记 **甲**。\n\n| 甲 | 乙 |\n|---|---|\n| A | B |\n\n普通文字 [参考][p]\n\n'.repeat(
              2000,
            ) + '[p]: https://example.com\n'
          )
        case 'fence':
          return (
            '## 代码\n\n```js\n' + 'const abc = [1, 2, 3]; // 中文注释\n'.repeat(12000) + '```\n\n尾声\n'
          )
        case 'grid':
          return (
            '## 记录\n\n| 名称 | 进度 | 备注 |\n|---|---|---|\n' +
            '| 一 | 已完成 | **重要** |\n'.repeat(12000) +
            '\n结尾\n'
          )
        case 'single':
          return '长风破浪会有时。'.repeat(20000)
      }
    }
    const doc = generate()
    const start = performance.now()
    ed.setText(doc)
    const setup = performance.now() - start
    ed.focus()
    const next = () => new Promise(requestAnimationFrame)
    await next()
    await next()
    const { lines } = ed.view.state.doc
    const pos =
      name === 'single' ? doc.length / 2 : ed.view.state.doc.line(Math.floor(lines * 0.85)).from
    ed.goTo(pos)
    for (let i = 0; i < 10; i++) {
      await next()
      const cursor = ed.view.coordsAtPos(pos)
      if (cursor && cursor.top > 0 && cursor.bottom < innerHeight) break
    }
    await new Promise((resolve) => setTimeout(resolve, 300))
    return { name, length: doc.length, lines, setup: +setup.toFixed(2), pos }
  }, name)
}

async function sample(page: Page, name: Sample) {
  const setup = await load(page, name)
  const cdp = await page.context().newCDPSession(page)
  const heap = async () => {
    await cdp.send('HeapProfiler.collectGarbage')
    return +((await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576).toFixed(2)
  }
  try {
    const beforeMiB = await heap()
    const result = await page.evaluate(async (pos) => {
      const ed = window.testEditor
      const next = () => new Promise<number>((resolve) => requestAnimationFrame(resolve))
      const summary = (values: number[]) => {
        values.sort((a, b) => a - b)
        const percentile = (p: number) => +values[Math.ceil(values.length * p) - 1].toFixed(2)
        return { p50: percentile(0.5), p95: percentile(0.95), max: percentile(1) }
      }
      const before = ed.text
      const input: number[] = [],
        frame: number[] = []
      let last = await next(),
        size = 0
      // One character per frame. Exclude warmup and correctness checks from
      // the measured interval. Frame intervals are separate from dispatch.
      for (let i = 0; i < 45; i++) {
        const start = performance.now()
        ed.view.dispatch({
          changes: { from: pos + i, insert: '中' },
          selection: { anchor: pos + i + 1 },
          userEvent: 'input.type',
        })
        size = ed.text.length
        const elapsed = performance.now() - start
        const tick = await next()
        if (i >= 5) {
          input.push(elapsed)
          frame.push(tick - last)
        }
        last = tick
      }
      const expected = before.slice(0, pos) + '中'.repeat(45) + before.slice(pos)
      const valid =
        ed.text === expected &&
        ed.view.state.doc.toString() === expected &&
        ed.selection.from === pos + 45
      return {
        valid,
        size,
        dispatchMs: summary(input),
        frameMs: summary(frame),
        nodes: document.getElementsByTagName('*').length,
      }
    }, setup.pos)
    expect(result.valid).toBe(true)
    expect(result.size).toBe(setup.length + 45)
    const afterMiB = await heap()
    return { ...setup, ...result, beforeMiB, afterMiB }
  } finally {
    await cdp.detach()
  }
}

export async function profileEditor(page: Page, info: TestInfo) {
  info.setTimeout(240_000)
  const samples = []
  for (let round = 1; round <= 3; round++) {
    for (const name of cases) {
      const row = { round, ...(await sample(page, name)) }
      samples.push(row)
      console.log('Editor profile', JSON.stringify(row))
    }
  }
  const path = info.outputPath('editor-profile.json')
  await writeFile(
    path,
    JSON.stringify(
      {
        browser: page.context().browser()?.version(),
        viewport: page.viewportSize(),
        sampleCount: 40,
        warmup: 5,
        rounds: 3,
        samples,
      },
      null,
      2,
    ) + '\n',
  )
  await info.attach('editor-profile.json', { path, contentType: 'application/json' })
}
