// Dev-server-only adapter. Release builds invoke Rust directly.
import { fileName, joinPath } from '../src/document'
import extensions from '../src-tauri/languages.json'

const roots: Record<string, string> = {
  ...Object.fromEntries(Object.entries(extensions).map(([tag, { folder }]) => [tag, 'D:/' + folder])),
  'zh-CN': 'D:/Folby 手记',
  en: 'D:/Folby Notebook',
  ja: 'D:/Folby ノート',
}
let root = roots['zh-CN']
const samples = import.meta.glob(
  [
    '../examples/**/*.md',
    '../examples-en/**/*.md',
    '../examples-ja/**/*.md',
    '../src-tauri/notebooks/**/*.md',
  ],
  {
    query: '?raw',
    import: 'default',
    eager: true,
  },
)
const files = new Map(
  Object.entries(samples).map(([key, value]) => [
    key.replace(
      /^\.\.\/(?:examples(?:-(en|ja))?|src-tauri\/notebooks\/([^/]+))/,
      (_, language, pack) => roots[pack || language || 'zh-CN'],
    ),
    String(value).replace(/\r\n/g, '\n'),
  ]),
)
const drafts = new Map<string, unknown>()
const versions = new Map<string, number>()
const recent = new Set<string>()

const backups = new Map<string, { id: string; text: string; modified: number; size: number }[]>()
type TestCommand =
  | 'browse'
  | 'read_image'
  | 'list_history'
  | 'read_history'
  | 'publish_html'
  | 'upload_image'
  | 'fetch_remote_image'
  | 'save_image'
  | 'pick_image'
  | 'check_asset'
  | 'export_bundle'
// Vite may load the adapter with an HMR timestamp or its canonical URL.
type Simulation = Map<string, (args: Record<string, unknown>) => unknown>
const page = globalThis as typeof globalThis & { testImageHandlers?: Simulation }
const handlers = (page.testImageHandlers ??= new Map())
// Only the Vite test adapter can override native transfers. Production builds
// call the Rust commands unconditionally, with no global hooks.
export function simulate(name: TestCommand, handler: (args: Record<string, unknown>) => unknown) {
  handlers.set(name, handler)
}
export async function dispatch(name: string, args: Record<string, unknown>) {
  if (handlers.has(name)) return handlers.get(name)!(args)
  if (name === 'check_update') return { state: 'current' }
  const path = String(args.path)
  const entry = (path: string) => ({ path, name: fileName(path), isDir: !files.has(path) })
  switch (name) {
    case 'launch_files':
      return []
    case 'list_drafts':
      return Array.from(drafts.values())
    case 'save_draft':
      drafts.set(String(args.id), args)
      return
    case 'remove_draft':
      drafts.delete(String(args.id))
      return
    case 'load_settings':
      return JSON.parse(localStorage.getItem('settings') || '{}')
    case 'save_settings':
      localStorage.setItem('settings', JSON.stringify(args.settings))
      return
    case 'get_recent':
      return Array.from(recent).reverse().map(entry)
    case 'clear_recent':
      recent.clear()
      return
    case 'list_history':
      return (backups.get(path) ?? []).map(({ id, modified, size }) => ({ id, modified, size }))
    case 'read_history':
      return backups.get(path)?.find((b) => b.id === args.id)?.text
    case 'clear_history':
      backups.clear()
      return
    case 'starter_folder':
      root = roots[String(args.locale)] || roots['zh-CN']
      return root
    case 'read_file':
      if (!files.has(path)) throw new Error('文件不存在')
      recent.add(path)
      return {
        path,
        text: files.get(path),
        eol: 'LF',
        version: String(versions.get(path) || 1),
        bom: false,
        modified: Date.now(),
      }
    case 'search_folder': {
      const query = String(args.query)
      const fold = (s: string) => (args.caseSensitive ? s : s.toLowerCase())
      const relevant = [...files].filter(([p]) => p.startsWith(path + '/'))
      const matches = relevant.flatMap(([file, text]) => {
        const from = fold(text).indexOf(fold(query))
        return from < 0
          ? []
          : [
              {
                path: file,
                name: fileName(file),
                from,
                to: from + query.length,
                line: text.slice(0, from).split('\n').length,
                excerpt: text.slice(Math.max(0, from - 15), from + 25),
              },
            ]
      })
      return { matches, truncated: false, scanned: relevant.length }
    }
    case 'check_file':
      return 'unchanged'
    case 'pick_save':
      return joinPath(root, String(args.name))
    case 'pick':
      return []
    case 'save_file':
      if (files.has(path)) {
        const text = files.get(path)!
        const entries = backups.get(path) ?? []
        entries.unshift({
          id: String(versions.get(path) ?? 1),
          text,
          modified: Date.now(),
          size: new TextEncoder().encode(text).length,
        })
        backups.set(path, entries.slice(0, 40))
      }
      files.set(path, String(args.text))
      versions.set(path, (versions.get(path) || 1) + 1)
      return { path, version: String(versions.get(path)), modified: Date.now() }
    case 'rename_file': {
      const dst = path.replace(/[^/]+$/, String(args.name))
      if (files.has(dst)) throw Error('文件已存在')
      files.set(dst, files.get(path)!)
      files.delete(path)
      return dst
    }
    case 'list_folder':
      return Array.from(
        new Set(
          [...files.keys()]
            .filter((k) => k.startsWith(path + '/'))
            .map((k) => path + '/' + k.slice(path.length + 1).split('/')[0]),
        ),
      ).map(entry)
    case 'check_asset': {
      const src = String(args.src)
      if (args.kind === 'image')
        return src === '插图/湖上.webp' || src === 'assets/lake.webp'
          ? { ok: true, extension: 'webp' }
          : { ok: false }
      return {
        ok: files.has(
          joinPath(path.slice(0, path.lastIndexOf('/')), decodeURIComponent(src.split('#')[0])),
        ),
      }
    }
    case 'read_image': {
      if (args.src !== '插图/湖上.webp' && args.src !== 'assets/lake.webp') return ''
      const blob = await (await fetch('/examples/插图/湖上.webp')).blob()
      const fr = new FileReader()
      return new Promise((resolve) => {
        fr.onload = () => resolve(fr.result)
        fr.readAsDataURL(blob)
      })
    }
    default:
      throw Error('请在桌面应用内使用此功能')
  }
}
