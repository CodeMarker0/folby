import {
  collectAssets,
  type Inventory,
  type CheckedAsset,
  type Link,
  type Diagram,
  type Issue,
} from './scan'

export type Inspector = {
  verify: (link: Link) => Promise<CheckedAsset>
  render: (chart: Diagram) => Promise<unknown>
  progress?: (done: number, total: number) => void
}
export function analyzeDraft(text: string, signal: AbortSignal) {
  return new Promise<Inventory>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const worker = new Worker(new URL('./scan.worker.ts', import.meta.url), {
      type: 'module',
      name: 'manuscript-check',
    })
    const stop = () => {
      clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
      worker.terminate()
    }
    const fail = () => {
      stop()
      reject(Error('SCAN_FAILED'))
    }
    const abort = () => {
      stop()
      reject(new DOMException('Aborted', 'AbortError'))
    }
    const timeout = setTimeout(fail, 20000)
    signal.addEventListener('abort', abort, { once: true })
    worker.onmessage = ({ data }) => {
      if (!data) {
        fail()
        return
      }
      stop()
      resolve(data)
    }
    worker.onerror = worker.onmessageerror = fail
    worker.postMessage(text)
  })
}
export async function validate(scan: Inventory, inspector: Inspector, signal: AbortSignal) {
  const issues: Issue[] = [...scan.issues]
  const images = new Map<string, CheckedAsset>()
  const jobs = [...new Map(scan.refs.map((l) => [l.kind + '\n' + l.src, l])).values()]
  const verified = new Map<string, CheckedAsset>()
  const total = jobs.length + scan.charts.length
  let done = 0,
    cursor = 0
  let incomplete = scan.incomplete
  const next = () => inspector.progress?.(++done, total)
  const aborted = () => {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
  }
  const expired = Date.now() + 45000
  async function checkLocal() {
    while (cursor < jobs.length) {
      aborted()
      if (Date.now() > expired) {
        incomplete = true
        break
      }
      const link = jobs[cursor++]
      const result = await inspector.verify(link)
      aborted()
      verified.set(link.kind + '\n' + link.src, result)
      if (link.kind === 'image') images.set(link.src, result)
      next()
    }
  }
  async function checkCharts() {
    for (const chart of scan.charts) {
      aborted()
      if (Date.now() > expired) {
        incomplete = true
        break
      }
      try {
        await inspector.render(chart)
      } catch {
        aborted()
        issues.push({ ...chart, code: 'diagram', detail: 'Mermaid', priority: 'error' })
      }
      next()
    }
  }
  await Promise.all([checkLocal(), checkLocal(), checkCharts()])
  aborted()
  for (const link of scan.refs) {
    const item = verified.get(link.kind + '\n' + link.src)
    if (item && !item.ok)
      issues.push({ ...link, link, code: 'missing', priority: 'error', detail: link.src.slice(0, 180) })
    else if (item?.ok && link.kind === 'document')
      issues.push({
        ...link,
        link,
        code: 'relative',
        priority: 'notice',
        detail: link.src.slice(0, 180),
      })
  }
  if (incomplete && !scan.incomplete)
    issues.push({ from: 0, to: 0, line: 1, code: 'truncated', priority: 'error', detail: '' })
  const rank = { error: 0, notice: 1, tip: 2 }
  issues.sort((a, b) => rank[a.priority] - rank[b.priority] || a.from - b.from)
  const assets = collectAssets(scan.refs, images)
  return { assets, issues, incomplete }
}
