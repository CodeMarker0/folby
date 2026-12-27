import type { BrowserFeatures } from '../../src/host'
import type { Draft, Settings } from '../../src/document'
import { fileName, proposedName } from '../../src/document'
import { t } from '../../src/i18n'
import { confirmChoice, icon, inputDialog, run } from '../../src/ui'
import { ArrowDownToLine, FileDown, FileUp, HardDrive, Trash2 } from 'lucide'
import { choice, htmlLang, remember, siteLanguage } from '../lang'
import { Notebook, root, StorageFailure, serializeMarkdown, validName } from './storage'
import { asDataURL, asset, bundle, download, importFiles, picker, raster, type Bundle } from './files'
import { samples, word } from './words'

export const desktop = false
export const runtime = 'web'
export const win = undefined
const db = new Notebook()
const jobs = new Map<string, AbortController>()
let initial = siteLanguage()
const bar = () => document.getElementById('webbar')!
const mobile = matchMedia('(max-width: 740px)')

function storageError(error: unknown): never {
  if (error === 'CONFLICT') throw error
  if (error instanceof StorageFailure) throw Error(word(error.code))
  if (
    (error instanceof DOMException &&
      [
        'QuotaExceededError',
        'InvalidStateError',
        'UnknownError',
        'SecurityError',
        'AbortError',
      ].includes(error.name)) ||
    !('indexedDB' in window)
  ) {
    bar().classList.add('unavailable')
    bar().querySelector('.local')!.textContent = word('storage')
    throw Error(word('storage'))
  }
  throw error
}

export const browser: BrowserFeatures = {
  image(src) {
    return asset(db, src)
  },
  example(guide) {
    return word(guide ? 'guide' : 'title', initial)
  },
  attach(session, open, refresh) {
    const button = bar().querySelector('button')!
    button.onclick = () => run(open)
    const save = () => {
      if (!session.initialized || session.closing) return
      try {
        if (session.active) sessionStorage.setItem('folby.activeDraft', session.active.id)
        else sessionStorage.removeItem('folby.activeDraft')
      } catch {}
      run(() => session.flushDrafts())
      run(() => session.remember(true))
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) save()
    })
    window.addEventListener('pagehide', save)
    window.addEventListener('beforeunload', (e) => {
      if (!session.initialized || session.closing) return
      try {
        const pending = session.tabs.filter((tab) => !tab.deferred && tab.text !== tab.saved)
        db.checkpoint(
          pending.map(({ id, path, version, text, eol, bom }) => ({
            id,
            path,
            version,
            text,
            eol,
            bom,
          })),
        )
        for (const tab of pending) tab.draftCreated = true
        save()
      } catch {
        e.preventDefault()
        e.returnValue = true
      }
      if (session.tabs.some((tab) => tab.retryDraft || tab.saving)) {
        e.preventDefault()
        e.returnValue = true
      }
    })
    window.addEventListener('focus', () => {
      if (session.initialized) run(refresh)
    })
    const sidebar = document.getElementById('sidebar')!
    const hide = () => {
      if (
        mobile.matches &&
        session.settings.sidebar &&
        !document.documentElement.classList.contains('no-side')
      )
        sidebar.querySelector<HTMLButtonElement>('.panel-toggle')?.click()
    }
    sidebar.addEventListener('click', (e) => {
      if ((e.target as Element).closest('.tree-node,.outline-item,.config')) hide()
    })
    document.querySelector('main')!.addEventListener('pointerdown', (e) => {
      if (mobile.matches && !document.documentElement.classList.contains('no-side')) {
        e.preventDefault()
        hide()
      }
    })
    mobile.addEventListener('change', hide)
    browser.translate()
  },
  translate() {
    const node = bar()
    document.querySelector('#brand strong')!.textContent = word('notebook')
    node.querySelector<HTMLAnchorElement>('.home')!.title = word('home')
    node.querySelector('button')!.replaceChildren(icon(FileUp, 15), word('import'))
    node.querySelector('.get')!.replaceChildren(icon(ArrowDownToLine, 15), word('download'))
    const info = node.querySelector<HTMLElement>('.local')!
    info.title = word('privacy')
    if (!node.classList.contains('unavailable')) info.replaceChildren(icon(HardDrive, 14), word('local'))
  },
  markdown(tab) {
    return {
      name: word('export'),
      glyph: FileDown,
      fn: () => {
        const name = tab.path ? fileName(tab.path) : proposedName(tab.text, tab.name)
        download(name, new Blob([serializeMarkdown(tab)], { type: 'text/markdown;charset=utf-8' }))
      },
    }
  },
  remove(session, { path, name }) {
    return {
      name: word('del'),
      glyph: Trash2,
      danger: true,
      fn: async () => {
        try {
          const file = await db.find(path)
          const tab = session.find(path)
          if (
            !file ||
            (tab &&
              !tab.deferred &&
              (tab.saved !== tab.text || tab.version !== file.version || tab.saving))
          )
            throw new StorageFailure('blocked')
          if ((await confirmChoice(name, word('erase'), [word('del'), t('取消')], 0)) !== 0) return
          if (tab) {
            await session.close(tab)
            if (session.tabs.includes(tab)) return
          }
          await db.change(path, { removeVersion: file.version })
          session.forgetClosed()
          session.callbacks.files()
          await session.remember(true)
        } catch (e) {
          storageError(e)
        }
      },
    }
  },
}

export async function call<T = void>(command: string, args: Record<string, unknown> = {}): Promise<T> {
  try {
    return (await dispatch(command, args)) as T
  } catch (e) {
    return storageError(e)
  }
}

async function dispatch(command: string, args: Record<string, unknown>) {
  const path = String(args.path),
    src = String(args.src)
  switch (command) {
    case 'load_settings': {
      const theme = choice('theme')
      const settings = await db.seed(samples(initial), {
        root,
        sidebar: !mobile.matches,
        language: choice('lang') ? htmlLang[initial] : 'system',
        theme: theme === 'dark' || theme === 'light' ? theme : 'system',
        autosave: true,
        active: root + '/' + browser.example(false),
        autoUpdate: false,
        autoLoadImages: false,
        opened: samples(initial)
          .map((doc) => root + '/' + doc.name)
          .slice(0, 1),
      })
      // Follow a new website choice once. Keep subsequent in-editor preferences
      // and never replace an existing notebook to change its language.
      if (choice('lang') === initial && choice('playLocale') !== initial) {
        settings.language = htmlLang[initial]
        remember('playLocale', initial)
      }
      const names = await db.entries()
      initial =
        (['en', 'zh', 'ja'] as const).find((lang) =>
          names.some(({ name }) => name === word('title', lang)),
        ) ?? initial
      return {
        ...settings,
        root,
        sidebar: !mobile.matches && settings.sidebar,
        autoUpdate: false,
        autoLoadImages: false,
      }
    }
    case 'save_settings':
      return db.settings(args.settings as Settings)
    case 'launch_files':
      return []
    case 'starter_folder':
      return root
    case 'list_drafts': {
      const list = await db.drafts()
      try {
        const id = sessionStorage.getItem('folby.activeDraft')
        const at = list.findIndex((d) => d.id === id)
        if (at > 0) list.unshift(...list.splice(at, 1))
      } catch {}
      return list
    }
    case 'save_draft':
      return db.draft(args as unknown as Draft)
    case 'remove_draft':
      return db.discard(String(args.id))
    case 'get_recent':
      return db.recent()
    case 'clear_recent':
      return db.clearRecent()
    case 'list_history':
      return db.history(path)
    case 'clear_history':
      return db.clearHistory()
    case 'read_history':
      return db.snapshot(path, String(args.id))
    case 'list_folder':
      return path === root ? db.entries() : []
    case 'search_folder':
      return db.search(String(args.query), !!args.caseSensitive)
    case 'read_file':
      return db.read(path)
    case 'save_file':
      return db.save(args as unknown as Parameters<Notebook['save']>[0])
    case 'rename_file':
      return db.change(path, { name: String(args.name) })
    case 'check_file': {
      const file = await db.find(path)
      return !file ? 'missing' : file.version === args.version ? 'unchanged' : 'changed'
    }
    case 'pick':
      return importFiles(db, await picker('.md,.markdown,.mdown,.mkd,.mkdn,.mdx,.txt', true))
    case 'pick_save': {
      const value = await inputDialog(t('另存为 Markdown'), String(args.name), t('保存'))
      if (!value) return null
      const name = validName(value)
      if ((await db.entries()).some((e) => e.name.toLowerCase() === name.toLowerCase()))
        throw new StorageFailure('exists')
      return root + '/' + name
    }
    case 'pick_image': {
      const [file] = await picker('image/png,image/jpeg,image/webp,image/gif,image/avif')
      return file ? asDataURL(file) : null
    }
    case 'save_image': {
      const { src, blob } = raster(String(args.dataUrl))
      await db.saveImage(src, blob)
      return src
    }
    case 'validate_image_data': {
      try {
        raster(String(args.dataUrl))
        return true
      } catch {
        return false
      }
    }
    case 'read_image': {
      const file = await asset(db, src)
      return file ? asDataURL(file) : ''
    }
    case 'check_asset': {
      if (args.kind === 'image')
        return { ok: !!(await asset(db, src)), extension: src.split('.').at(-1) }
      try {
        return {
          ok: !!(await db.find(root + '/' + decodeURIComponent(src.split('#')[0]).replace(/^\.\//, ''))),
        }
      } catch {
        return { ok: false }
      }
    }
    case 'publish_html':
      return download(
        String(args.name),
        new Blob([String(args.html)], { type: 'text/html;charset=utf-8' }),
      )
    case 'cancel_bundle':
      return jobs.get(String(args.jobId))?.abort()
    case 'export_bundle': {
      const request = args.request as Bundle
      const job = new AbortController()
      jobs.set(request.jobId, job)
      try {
        return await bundle(db, request, job.signal)
      } finally {
        jobs.delete(request.jobId)
      }
    }
    case 'browse': {
      const url = new URL(String(args.href))
      if (url.protocol === 'https:' || url.protocol === 'http:')
        window.open(url, '_blank', 'noopener,noreferrer')
      return
    }
    default:
      throw new Error('Unsupported browser operation: ' + command)
  }
}
export function callRaw(): never {
  throw new Error('Native IPC unavailable')
}
