import type { DocFile, Draft, Entry, Settings } from '../../src/document'
import { fileName } from '../../src/document'
import { draftId } from '../../src/buffers'

export const root = 'Folby'
const stores = ['files', 'drafts', 'history', 'images', 'meta'] as const
type Store = (typeof stores)[number]
type Transaction = (table: Store) => IDBObjectStore
type Manuscript = Pick<DocFile, 'text' | 'eol' | 'bom'>
type Write = Manuscript & { path: string; version: string | null; force: boolean }
export type Sample = Manuscript & { name: string }
export type ErrorKey = 'invalid' | 'exists' | 'missing' | 'storage' | 'image' | 'size' | 'blocked'
export class StorageFailure extends Error {
  constructor(readonly code: ErrorKey) {
    super(code)
  }
}

export function validName(value: string) {
  const name = value.trim().normalize('NFC')
  if (
    !name ||
    name.length > 160 ||
    /[\\\/:*?"<>|\x00-\x1f\x7f]/.test(name) ||
    name.startsWith('.') ||
    /[ .]$/.test(name)
  )
    throw new StorageFailure('invalid')
  return /\.(md|markdown|mdown|mkdn?|mdx|txt)$/i.test(name) ? name : name + '.md'
}
export function parseMarkdown(bytes: Uint8Array): Manuscript {
  if (bytes.length > 16 * 1024 * 1024) throw new StorageFailure('size')
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new StorageFailure('invalid')
  }
  if (text.includes('\0')) throw new StorageFailure('invalid')
  const eol = text.match(/\r\n?|\n/)?.[0]
  return {
    text: text.replace(/\r\n?/g, '\n'),
    eol: eol === '\r\n' ? 'CRLF' : eol === '\r' ? 'CR' : 'LF',
    bom: bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191,
  }
}
export function serializeMarkdown({ text, bom, eol }: Manuscript) {
  return (
    (bom ? '\ufeff' : '') + (eol === 'LF' ? text : text.replaceAll('\n', eol === 'CRLF' ? '\r\n' : '\r'))
  )
}
function pathFor(name: string) {
  return root + '/' + validName(name)
}
function entry(path: string): Entry {
  return { path, name: fileName(path), isDir: false }
}
function request<T>(query: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    query.onsuccess = () => resolve(query.result)
    query.onerror = () => reject(query.error)
  })
}
function openDB(name: string) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name, 1)
    req.onupgradeneeded = () => {
      for (const key of stores) req.result.createObjectStore(key)
    }
    req.onsuccess = () => {
      const db = req.result
      db.onversionchange = () => db.close()
      resolve(db)
    }
    req.onerror = () => reject(req.error)
    req.onblocked = () => reject(new StorageFailure('blocked'))
  })
}
async function recent(table: Transaction, path?: string, forget?: string) {
  const meta = table('meta')
  const list: string[] = (await request(meta.get('recent'))) ?? []
  if (!path && !forget) return list
  const updated = list.filter((p) => p !== forget && p !== path)
  if (path) updated.unshift(path)
  await request(meta.put(updated.slice(0, 40), 'recent'))
  return updated
}
// Keep snapshot metadata in the key. Listing history never reads 40 full manuscripts.
async function snapshots(table: Transaction, path: string) {
  const keys = await request(table('history').getAllKeys(IDBKeyRange.bound([path], [path, []])))
  return (keys as [string, number, string, number][]).reverse()
}
export class Notebook {
  private connection?: Promise<IDBDatabase>
  private current?: IDBDatabase
  constructor(private readonly name = 'folby-notebook') {}
  async close() {
    ;(await this.connection)?.close()
    this.connection = undefined
    this.current = undefined
  }
  // Do not wait for a promise or a timer while the browser is tearing down the page.
  checkpoint(items: Omit<Draft, 'modified'>[]) {
    if (!this.current || !items.length) return
    const tx = this.current.transaction('drafts', 'readwrite')
    for (const item of items) tx.objectStore('drafts').put({ ...item, modified: Date.now() }, item.id)
    tx.commit?.()
  }
  private async run<T>(scope: Store[], write: boolean, op: (table: Transaction) => Promise<T>) {
    const db = await (this.connection ??= openDB(this.name).catch((error) => {
      this.connection = undefined
      throw error
    }))
    this.current = db
    const tx = db.transaction(scope, write ? 'readwrite' : 'readonly')
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? new StorageFailure('storage'))
    })
    try {
      const result = await op((name) => tx.objectStore(name))
      await done
      return result
    } catch (e) {
      try {
        tx.abort()
      } catch {}
      await done.catch(() => {})
      throw e
    }
  }
  private get<T>(store: Store, key: string) {
    return this.run([store], false, (table) => request<T | undefined>(table(store).get(key)))
  }
  private put(store: Store, key: string, value: unknown) {
    return this.run([store], true, (table) => request(table(store).put(value, key)))
  }
  seed(examples: Sample[], settings: Partial<Settings>) {
    return this.run(['files', 'meta'], true, async (table) => {
      const current: Settings | undefined = await request(table('meta').get('settings'))
      if (current) return current
      for (const { name, ...sample } of examples) {
        const path = pathFor(name)
        await request(
          table('files').add({ ...sample, path, version: draftId(), modified: Date.now() }, path),
        )
      }
      await request(table('meta').put(settings, 'settings'))
      return settings
    })
  }
  settings(settings: Settings) {
    return this.put('meta', 'settings', settings)
  }
  draft(draft: Omit<Draft, 'modified'>) {
    return this.put('drafts', draft.id, { ...draft, modified: Date.now() })
  }
  drafts() {
    return this.run(['drafts'], false, async (table) => {
      const drafts: Draft[] = await request(table('drafts').getAll())
      return drafts.sort((a, b) => b.modified - a.modified)
    })
  }
  discard(id: string) {
    return this.run(['drafts'], true, (table) => request(table('drafts').delete(id)))
  }
  recent() {
    return this.run(['meta'], false, async (table) => (await recent(table)).map(entry))
  }
  clearRecent() {
    return this.put('meta', 'recent', [])
  }
  entries() {
    return this.run(['files'], false, async (table) =>
      (await request(table('files').getAllKeys())).map((path) => entry(String(path))),
    )
  }
  async find(path: string) {
    return this.get<DocFile>('files', path)
  }
  read(path: string) {
    return this.run(['files', 'meta'], true, async (table) => {
      const record: DocFile | undefined = await request(table('files').get(path))
      if (!record) throw new StorageFailure('missing')
      await recent(table, path)
      return record
    })
  }
  save(input: Write) {
    const { path, text, bom, eol, version, force } = input
    if (path !== pathFor(fileName(path))) throw new StorageFailure('invalid')
    return this.run(['files', 'history', 'meta'], true, async (table) => {
      const files = table('files')
      const old: DocFile | undefined = await request(files.get(path))
      // A new path selected in a dialog is never a license to clobber another tab.
      if (version === null && old) throw new StorageFailure('exists')
      if (!force && (old?.version ?? null) !== version) throw 'CONFLICT'
      const modified = Math.max(Date.now(), (old?.modified ?? 0) + 1)
      if (old && old.text !== text) {
        const history = table('history')
        const size = new TextEncoder().encode(old.text).length
        await request(history.put(old.text, [path, old.modified, old.version, size]))
        let bytes = 0
        const keys = await snapshots(table, path)
        for (const [index, key] of keys.entries()) {
          bytes += key[3]
          if (index >= 40 || (index > 0 && bytes > 32 * 1024 * 1024)) await request(history.delete(key))
        }
      }
      const result = { path, modified, version: draftId() }
      await request(files.put({ ...result, text, bom, eol }, path))
      await recent(table, path)
      return result
    })
  }
  import(files: Sample[]) {
    return this.run(['files'], true, async (table) => {
      const paths: string[] = []
      const store = table('files')
      const taken = new Set((await request(store.getAllKeys())).map((k) => String(k).toLowerCase()))
      for (const { name, ...content } of files) {
        const proposed = pathFor(name)
        let path = proposed
        for (let i = 2; taken.has(path.toLowerCase()); i++)
          path = proposed.replace(/(\.[^.]+)$/, ' (' + i + ')$1')
        taken.add(path.toLowerCase())
        await request(store.add({ ...content, path, version: draftId(), modified: Date.now() }, path))
        paths.push(path)
      }
      return paths
    })
  }
  change(path: string, destination: { name: string } | { removeVersion: string }) {
    return this.run(['files', 'drafts', 'history', 'meta'], true, async (table) => {
      const files = table('files')
      const file: DocFile | undefined = await request(files.get(path))
      if (!file) throw new StorageFailure('missing')
      const next = 'name' in destination ? pathFor(destination.name) : undefined
      if ('removeVersion' in destination && file.version !== destination.removeVersion)
        throw new StorageFailure('blocked')
      if (next) {
        if (await request(files.count(next))) throw new StorageFailure('exists')
        await request(files.add({ ...file, path: next }, next))
      }
      const drafts: Draft[] = await request(table('drafts').getAll())
      for (const draft of drafts)
        if (draft.path === path) {
          if (!next) throw new StorageFailure('blocked')
          await request(table('drafts').put({ ...draft, path: next }, draft.id))
        }
      const history = table('history')
      for (const key of await snapshots(table, path)) {
        if (next) await request(history.add(await request(history.get(key)), [next, ...key.slice(1)]))
        await request(history.delete(key))
      }
      await request(files.delete(path))
      await recent(table, next, path)
      return next
    })
  }
  history(path: string) {
    return this.run(['history'], false, async (table) =>
      (await snapshots(table, path)).map(([, modified, id, size]) => ({ modified, id, size })),
    )
  }
  snapshot(path: string, id: string) {
    return this.run(['history'], false, async (table) => {
      const key = (await snapshots(table, path)).find((key) => key[2] === id)
      if (!key) throw new StorageFailure('missing')
      return request<string>(table('history').get(key))
    })
  }
  clearHistory() {
    return this.run(['history'], true, (table) => request(table('history').clear()))
  }
  async image(src: string) {
    const image = await this.get<{ bytes: ArrayBuffer; type: string }>('images', src)
    return image && new Blob([image.bytes], { type: image.type })
  }
  async saveImage(src: string, blob: Blob) {
    // Private WebKit stores can reject Blob values while accepting ArrayBuffer.
    return this.put('images', src, { bytes: await blob.arrayBuffer(), type: blob.type })
  }
  async search(query: string, sensitive: boolean) {
    const fold = (s: string) => (sensitive ? s : s.toLowerCase())
    const matches = []
    let scanned = 0
    const key = fold(query)
    if (key)
      for (const { path, name } of await this.entries()) {
        const doc = await this.find(path)
        if (!doc || doc.text.length > 8 * 1024 * 1024) continue
        scanned++
        const body = fold(doc.text)
        let from = body.indexOf(key)
        let line = 1,
          previous = 0
        while (from !== -1) {
          const to = from + query.length
          for (let i = previous; i < from; i++) if (body[i] === '\n') line++
          previous = from
          matches.push({
            path,
            name,
            from,
            to,
            line,
            excerpt: doc.text.slice(Math.max(0, from - 35), to + 44),
          })
          if (matches.length >= 200) return { matches, scanned, truncated: true }
          from = body.indexOf(key, to)
        }
      }
    return { matches, scanned, truncated: false }
  }
}
