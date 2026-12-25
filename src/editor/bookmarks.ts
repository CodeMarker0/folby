import type { EditorState, Text } from '@codemirror/state'
import { metadataEnd } from './metadata'
import { indexAnchors } from './anchors'

const cache = new WeakMap<Text, Promise<Map<string, number>>>()
function collect(text: string, start: number) {
  if (text.length < 120000) return Promise.resolve(indexAnchors(text, start))
  return new Promise<Map<string, number>>((resolve, reject) => {
    const worker = new Worker(new URL('./anchors.worker.ts', import.meta.url), { type: 'module' })
    const stop = () => {
      clearTimeout(timer)
      worker.terminate()
    }
    const timer = window.setTimeout(() => {
      stop()
      reject()
    }, 10000)
    worker.onmessage = ({ data }) => {
      stop()
      resolve(data)
    }
    worker.onerror = () => {
      stop()
      reject()
    }
    worker.postMessage({ text, start })
  })
}

export async function bookmarkPosition(state: EditorState, text: string, key: string) {
  if (!/<a[ \t]/i.test(text)) return
  let pending = cache.get(state.doc)
  if (!pending) {
    pending = collect(text, metadataEnd(state))
    cache.set(state.doc, pending)
  }
  try {
    return (await pending).get(key)
  } catch {
    cache.delete(state.doc)
    return undefined
  }
}
