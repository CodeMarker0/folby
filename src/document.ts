import { t as tr } from './i18n'
import { locales, type Language } from './i18n'
import { imageDefaults, normalizeHost } from './image-policy'
export type Eol = 'LF' | 'CRLF' | 'CR'
export interface Entry {
  name: string
  path: string
  isDir: boolean
}
export interface Incoming {
  path: string
  isDir: boolean
  image?: string
  error?: string
}
export interface Draft {
  id: string
  path: string | null
  text: string
  version: string | null
  eol: Eol
  bom: boolean
  modified: number
}
export interface DocFile {
  path: string
  text: string
  version: string
  eol: Eol
  bom: boolean
  modified: number
}
export interface Heading {
  level: number
  label: string
  pos: number
  line: number
}
export interface Analysis {
  truncated: boolean
  headings: Heading[]
  words: number
  characters: number
  paragraphs: number
  minutes: number
  done: number
  total: number
}

export function fileName(path: string) {
  return path.split(/[\\/]/).pop() || path
}
export function stem(path: string) {
  return fileName(path).replace(/\.[^.]+$/, '')
}
export function equalPath(a?: string | null, b?: string | null) {
  if (typeof navigator !== 'undefined' && !navigator.platform.startsWith('Win'))
    return !!a && !!b && a === b
  return !!a && !!b && a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase()
}
export function joinPath(dir: string, name: string) {
  return dir.replace(/[\\/]$/, '') + (dir.includes('\\') ? '\\' : '/') + name
}
export function relativeDoc(path: string, href: string) {
  const name = decodeURIComponent(href.split('#')[0])
  if (/^[\\/]|[:?*<>"|]/.test(name) || !/\.(md|mdown|markdown|mkdn?|mdx|txt)$/i.test(name)) return
  const dirs = path.split(/[\\/]/)
  dirs.pop()
  for (const part of name.split(/[\\/]/)) {
    if (part === '..') {
      if (dirs.length < 2) return
      dirs.pop()
    } else if (part && part !== '.') dirs.push(part)
  }
  return dirs.join(path.includes('\\') ? '\\' : '/')
}

export function proposedName(text: string, fallback: string) {
  const match = /^#\s+(.+)$/m.exec(text.slice(0, 4096))?.[1]
  const name = (match || fallback)
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '')
    .trim()
    .slice(0, 80)
    // A title can end mid-emoji at the length cap. The native file picker
    // requires Unicode text. With the u flag, valid pairs stay intact.
    .replace(/[\ud800-\udfff]/gu, '')
    .replace(/[ .]+$/, '')
  return (name || tr('未命名')) + '.md'
}

export { analyze, countWords } from './analysis'

export interface ReadingPoint {
  anchor: number
  head: number
  top: number
  offset: number
  atStart: boolean
}
export interface StoredPoint {
  path: string
  version: string
  point: ReadingPoint
}
function validPoint(record: unknown): record is StoredPoint {
  if (!record || typeof record !== 'object') return false
  const { path, version, point } = record as StoredPoint
  return (
    typeof path === 'string' &&
    typeof version === 'string' &&
    !!point &&
    typeof point.atStart === 'boolean' &&
    [point.anchor, point.head, point.top, point.offset].every(
      (n) => Number.isSafeInteger(n) && n >= 0 && n <= 33554432,
    )
  )
}
export const defaults = {
  ...imageDefaults,
  language: 'system' as Language,
  accent: 'red' as 'red' | 'green' | 'blue' | 'purple' | 'ochre',
  letterSpace: 0,
  focusFade: 50,
  wheelZoom: true,
  theme: 'light' as 'light' | 'dark' | 'system' | 'paper',
  width: 720,
  fontSize: 17,
  lineHeight: 1.85,
  font: 'sans' as 'sans' | 'serif' | 'kai' | 'mono',
  autosave: false,
  autoUpdate: true,
  autoLoadImages: true,
  spellcheck: false,
  restore: true,
  sidebar: true,
  sideWidth: 242,
  toolbar: true,
  typewriter: false,
  toc: true,
  goal: 0,
  root: '',
  opened: [] as string[],
  positions: [] as StoredPoint[],
  rememberPosition: true,
  active: '',
  initialized: false,
}
export type Settings = typeof defaults
export function asSettings(raw: unknown): Settings {
  if (!raw || typeof raw !== 'object') return { ...defaults }
  const entries = Object.entries(raw).filter(
    ([k, v]) =>
      Object.hasOwn(defaults, k) &&
      typeof defaults[k as keyof Settings] === typeof v &&
      (typeof v !== 'number' || Number.isFinite(v)),
  )
  const next = { ...defaults, ...Object.fromEntries(entries) } as Settings
  if (next.language !== 'system' && !locales.includes(next.language)) next.language = 'system'
  if (!Array.isArray(next.opened)) next.opened = []
  next.opened = next.opened.filter((v) => typeof v === 'string' && v).slice(-80)
  next.positions = Array.isArray(next.positions) ? next.positions.filter(validPoint).slice(-80) : []
  if (!['red', 'green', 'blue', 'purple', 'ochre'].includes(next.accent)) next.accent = defaults.accent
  if (![0, 0.025, 0.05, 0.08].includes(next.letterSpace)) next.letterSpace = 0
  if (![35, 50, 65, 80].includes(next.focusFade)) next.focusFade = 50
  if (!Number.isSafeInteger(next.goal) || next.goal < 0 || next.goal > 99_999_999)
    next.goal = defaults.goal
  if (!['light', 'dark', 'system', 'paper'].includes(next.theme)) next.theme = defaults.theme
  if (!['sans', 'serif', 'kai', 'mono'].includes(next.font)) next.font = defaults.font
  next.sideWidth = Math.max(188, Math.min(416, next.sideWidth))
  next.width = Math.max(480, Math.min(1100, next.width))
  next.fontSize = Math.max(13, Math.min(28, next.fontSize))
  next.lineHeight = Math.max(1.4, Math.min(2.4, next.lineHeight))
  normalizeHost(next)
  return next
}
