import { t as tr, setLocale } from './i18n'
import type { EditorSnapshot } from './editor'
import { call, callRaw, desktop } from './host'
import { binaryWriteThreshold, decodeFile, draftId, encodeWrite, type WriteRequest } from './buffers'
import {
  asSettings,
  defaults,
  equalPath,
  fileName,
  proposedName,
  type Draft,
  type DocFile,
  type Settings,
  type Eol,
  type Entry,
  type ReadingPoint,
} from './document'
import { confirmChoice, notify, report, run } from './ui'

export interface Tab {
  id: string
  name: string
  untitled?: number
  path: string | null
  version: string | null
  text: string
  saved: string | null
  bom: boolean
  eol: Eol
  revision: number
  snap?: EditorSnapshot
  deferred?: boolean
  loading?: boolean
  used?: number
  point?: ReadingPoint
  queuedDraft?: number
  draftCreated?: boolean
  retryDraft?: boolean
  saving?: Promise<boolean>
  serial: Promise<void>
  draftTimer?: number
  autoTimer?: number
  external?: 'changed' | 'missing'
  unverified?: boolean
  recovered?: boolean
  fromHistory?: boolean
  busy?: boolean
}

export function dirty(t: Tab) {
  return t.text !== t.saved
}

function emptyUntitled(t: Tab) {
  return !t.path && !t.text && !dirty(t) && !t.recovered
}

function pathKey(path: string) {
  return typeof navigator === 'undefined' || navigator.platform.startsWith('Win')
    ? path.replaceAll('\\', '/').toLowerCase()
    : path
}

const closeWriteLimit = 1800

// A background check or an external writer can remain blocked after a
// removable volume disappears. Never keep the whole workspace frozen for it.
async function settledWithin(task: Promise<unknown>, ms: number) {
  let timer: number | undefined
  try {
    return await Promise.race([
      task.then(
        () => true,
        () => false,
      ),
      new Promise<boolean>((resolve) => {
        timer = window.setTimeout(() => resolve(false), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

export class Session {
  tabs: Tab[] = []
  active?: Tab
  settings: Settings = { ...defaults }
  initialized = false
  private _closing = false
  get closing() {
    return this._closing
  }
  private set closing(value: boolean) {
    this._closing = value
    this.callbacks.freeze(value)
  }
  private serial = 0
  private settingsTimer?: number
  private write: Promise<void> = Promise.resolve()
  private binaryWrites?: Promise<boolean>
  private stalledPreferences = false
  private closeWrite = new WeakMap<Tab, (busy: boolean) => void>()
  private opening = new Map<string, Promise<Tab>>()
  // Save As and rename do not change tab.path until native IO succeeds.
  // Reserve both names of a move together so failures never strand one.
  private reservedPaths = new Set<string>()
  private reservePaths(...paths: string[]) {
    const keys = paths.map(pathKey)
    if (keys.some((key) => this.reservedPaths.has(key) || this.opening.has(key)))
      throw Error(tr('其他文稿操作尚未完成，请稍后重试'))
    for (const key of keys) this.reservedPaths.add(key)
    return () => {
      for (const key of keys) this.reservedPaths.delete(key)
    }
  }
  private pendingChecks = new Map<Tab, Promise<void>>()
  private navigation = 0
  private foreground?: { key: string; path: string; ticket: number }
  private preserveSettings = false
  get navigating() {
    return !!this.foreground
  }
  private stopWaiting() {
    if (!this.foreground) return
    this.foreground = undefined
    this.callbacks.waiting?.(null)
  }
  cancelNavigation() {
    const foreground = this.foreground
    if (!foreground) return
    this.navigation++
    // Native reads may still be blocked. Detach the request so another open
    // can retry immediately, and ignore its eventual result.
    this.opening.delete(foreground.key)
    const target = this.find(foreground.path)
    if (target) target.loading = false
    this.stopWaiting()
    this.callbacks.tabs()
  }
  private closed: string[] = []
  get canReopen() {
    return this.closed.length > 0
  }
  forgetClosed() {
    this.closed = []
  }
  async clearRecent() {
    await call('clear_recent')
    this.forgetClosed()
    this.callbacks.recentChanged?.()
    notify(tr('已清除最近打开记录'))
  }
  async reopen() {
    const path = this.closed.at(-1)
    if (!path) {
      notify(tr('没有最近关闭的文稿'))
      return
    }
    const tab = await this.open(path)
    if (tab.deferred || !this.tabs.includes(tab)) return
    this.closed = this.closed.filter((item) => !equalPath(item, path))
  }
  reorder(tab: Tab, index: number) {
    if (this.closing) return
    const at = this.tabs.indexOf(tab)
    if (at < 0 || !Number.isInteger(index) || index < 0 || index >= this.tabs.length || at === index)
      return
    this.tabs.splice(at, 1)
    this.tabs.splice(index, 0, tab)
    this.callbacks.tabs()
    this.remember()
  }
  private lastUsed = 0
  private startupCancelled = false
  private cancelWait?: () => void
  skipStartup() {
    this.startupCancelled = true
    this.cancelWait?.()
  }
  get skipped() {
    return this.startupCancelled
  }
  async startupRead<T>(task: Promise<T>): Promise<T> {
    if (this.startupCancelled) {
      void task.catch(() => {})
      throw Error(tr('已跳过恢复'))
    }
    const stop = new Promise<never>((_, reject) => {
      this.cancelWait = () => reject(Error(tr('已跳过恢复')))
    })
    try {
      return await Promise.race([task, stop])
    } finally {
      this.cancelWait = undefined
    }
  }
  constructor(
    readonly callbacks: {
      switch: (last?: Tab) => void
      beforeLeave?: (tab: Tab) => void
      state: () => void
      tabs: () => void
      freeze: (value: boolean) => void
      waiting?: (path: string | null) => void
      files: () => void
      recentChanged?: () => void
      reload: (t: Tab) => void
    },
  ) {}

  private read(path: string) {
    return desktop
      ? call<ArrayBuffer>('read_file_bytes', { path }).then(decodeFile)
      : call<DocFile>('read_file', { path })
  }
  private async writeDocument<T = void>(name: 'save_file' | 'save_draft', args: WriteRequest) {
    if (desktop && args.text.length >= binaryWriteThreshold) {
      // Probe once, only for a large write. The probe cannot touch storage.
      this.binaryWrites ??= callRaw<boolean>('supports_binary_write', new Uint8Array([73, 80, 1])).catch(
        () => false,
      )
      if (await this.binaryWrites) {
        const bytes = encodeWrite(args)
        // Only select JSON before dispatch. Never retry a write after an
        // IPC error, because the OS may already have committed the file.
        if (bytes)
          return callRaw<T>(name === 'save_file' ? 'save_file_bytes' : 'save_draft_bytes', bytes)
      }
    }
    return call<T>(name, args)
  }
  private async *drafts() {
    if (desktop) {
      const ids = await this.startupRead(call<string[]>('list_draft_ids')).catch((e) => {
        if (!this.skipped) report(e)
        return []
      })
      for (const id of ids) {
        if (this.skipped) break
        try {
          yield await this.startupRead(call<Draft>('read_draft', { id }))
        } catch (e) {
          if (!this.skipped) report(e)
        }
      }
    } else {
      const drafts = await this.startupRead(call<Draft[]>('list_drafts')).catch((e) => {
        if (!this.skipped) report(e)
        return []
      })
      yield* drafts
    }
  }
  async load() {
    try {
      const raw = await this.startupRead(call<Record<string, unknown>>('load_settings'))
      this.settings = asSettings(raw)
      if (!(await setLocale(this.settings.language))) await setLocale('en')
      if (
        raw &&
        !Object.hasOwn(raw, 'rememberPosition') &&
        !Object.hasOwn(raw, 'positions') &&
        this.settings.opened.length > 24
      )
        await this.migrateAccess()
    } catch (e) {
      // A timeout or explicit skip must not replace the existing profile with
      // the default values when the delayed read finally resolves.
      this.preserveSettings = true
      if (!this.skipped) report(e)
    }
    if (this.skipped) return
    for await (const d of this.drafts()) {
      const t = this.blank()
      Object.assign(t, {
        ...d,
        saved: null,
        draftCreated: true,
        recovered: true,
        bom: !!d.bom,
        eol: d.eol || 'LF',
      })
      if (d.path) {
        t.untitled = undefined
        t.name = fileName(d.path)
        try {
          if (this.skipped) throw Error(tr('已跳过恢复'))
          const disk = await this.startupRead(this.read(d.path))
          if (disk.text === d.text) {
            Object.assign(t, disk, { saved: disk.text, recovered: false })
            try {
              await this.startupRead(call('remove_draft', { id: d.id }))
              t.draftCreated = false
            } catch (error) {
              if (!this.skipped) {
                t.retryDraft = true
                report(error)
              }
            }
          } else if (disk.version !== d.version) t.external = 'changed'
          else t.saved = disk.text
        } catch {
          t.external = 'missing'
        }
      }
      if (this.find(d.path)) {
        t.path = null
        t.version = null
        t.name += tr(' · 恢复副本')
        t.saved = null
        t.external = undefined
        t.recovered = true
      }
      this.tabs.push(t)
      if (!t.path) this.serial++
    }
  }

  private async migrateAccess() {
    // 1.0 persisted every filename but granted only the last 24 individual
    // paths. An open folder or recent entry may still cover the earlier tabs.
    const recent = await this.startupRead(call<Entry[]>('get_recent'))
    const { root, opened } = this.settings
    const roots = [root, ...(recent ?? []).filter((e) => e.isDir).map((e) => e.path)]
      .filter(Boolean)
      .map((p) => pathKey(p).replace(/\/$/, '') + '/')
    const files = new Set((recent ?? []).filter((e) => !e.isDir).map((e) => pathKey(e.path)))
    this.settings.opened = opened.filter((path, i) => {
      if (i >= opened.length - 24) return true
      const key = pathKey(path)
      return files.has(key) || roots.some((dir) => key.startsWith(dir))
    })
  }

  remember(flush = false) {
    if (!this.initialized || this.preserveSettings) return this.write
    clearTimeout(this.settingsTimer)
    const store = () => {
      const s = this.settings
      s.initialized = true
      s.emptyWorkspace = s.restore && this.tabs.length === 0
      const deferredActive = this.skipped && this.find(s.active)?.deferred ? s.active : ''
      s.active = s.restore ? this.active?.path || deferredActive : ''
      const paths = s.restore ? this.tabs.flatMap((t) => (t.path ? [t.path] : [])) : []
      if (paths.length > 80) {
        s.opened = paths.slice(-80)
        if (s.active && !s.opened.includes(s.active)) s.opened[0] = s.active
      } else s.opened = paths
      const positions = s.rememberPosition
        ? s.opened.flatMap((path) => {
            const t = this.find(path)
            if (!t || !t.path) return []
            if (t.deferred) return s.positions.filter((p) => equalPath(p.path, t.path))
            if (!t.point || !t.version || dirty(t)) return []
            return [{ path: t.path, version: t.version, point: t.point }]
          })
        : []
      s.positions = positions
      const settings = { ...s }
      this.write = this.write.catch(() => {}).then(() => call('save_settings', { settings }))
      return this.write
    }
    if (flush) return store()
    this.settingsTimer = window.setTimeout(() => run(store), 450)
    return this.write
  }

  translateUntitled() {
    for (const tab of this.tabs) {
      if (!tab.path && tab.untitled) tab.name = this.untitledName(tab.untitled)
    }
  }
  private untitledName(n: number) {
    return tr('未命名') + (n === 1 ? '' : ' ' + n)
  }
  private blank(): Tab {
    const n = this.serial + 1
    return {
      id: draftId(),
      path: null,
      untitled: n,
      name: this.untitledName(n),
      text: '',
      saved: '',
      eol: 'LF',
      bom: false,
      version: null,
      revision: 0,
      serial: Promise.resolve(),
    }
  }
  create(content = '') {
    const tab = this.blank()
    this.serial++
    if (content) this.edit(tab, content)
    this.tabs.push(tab)
    this.activate(tab)
    return tab
  }
  find(path?: string | null) {
    return this.tabs.find((t) => equalPath(t.path, path))
  }
  activate(t: Tab) {
    if (t.deferred && t.path) {
      run(() => this.open(t.path!))
      return
    }
    this.navigation++
    this.stopWaiting()
    if (this.active === t) return
    const last = this.active
    if (last) this.callbacks.beforeLeave?.(last)
    t.used = ++this.lastUsed
    this.active = t
    this.callbacks.switch(last)
    this.remember()
  }
  // Restoring a session stores the file names first. Never hydrate an
  // untouched background document just to draw its title or to close it.
  defer(paths: string[]) {
    for (const path of paths) {
      if (!path || this.find(path) || this.reservedPaths.has(pathKey(path))) continue
      this.tabs.push({ ...this.blank(), path, name: fileName(path), deferred: true })
    }
    if (this.active || this.initialized) this.callbacks.tabs()
    this.remember()
  }
  async restorePrevious() {
    const { opened, active } = this.settings
    this.defer(opened)
    if (this.skipped || this.active) return
    const target = this.find(active) ?? this.tabs[0]
    if (!target?.path) return
    try {
      await this.hydrate(target, true)
      this.activate(target)
    } catch (e) {
      if (this.skipped) return
      report(e)
      const fallback = this.tabs.at(-1)
      if (fallback?.path && fallback !== target) {
        try {
          await this.hydrate(fallback, true)
          this.activate(fallback)
        } catch (error) {
          if (!this.skipped) report(error)
        }
      }
    }
  }
  private async hydrate(tab: Tab, startup = false, current = () => true) {
    const path = tab.path!
    tab.loading = true
    if (this.active || this.initialized) this.callbacks.tabs()
    try {
      const task = this.read(path)
      const file = await (startup ? this.startupRead(task) : task)
      if (!current() || !tab.deferred) return tab
      if (tab.path !== path || !this.tabs.includes(tab)) throw Error(tr('文稿已关闭或移动'))
      const record = this.settings.positions.find(
        (p) => equalPath(p.path, file.path) && p.version === file.version,
      )
      Object.assign(tab, file, {
        name: fileName(file.path),
        saved: file.text,
        deferred: false,
        point: this.settings.rememberPosition ? record?.point : undefined,
      })
      return tab
    } finally {
      if (current()) {
        tab.loading = false
        if ((this.active || this.initialized) && tab.deferred) this.callbacks.tabs()
      }
    }
  }
  private canReplaceBlank(t: Tab, target?: Tab) {
    return (
      emptyUntitled(t) &&
      !t.revision &&
      !t.saving &&
      !t.busy &&
      this.tabs.every((tab) => tab === t || tab === target || tab.deferred)
    )
  }
  async open(path: string, select = true, startup = false): Promise<Tab> {
    const key = pathKey(path)
    if (this.reservedPaths.has(key)) throw Error(tr('其他文稿操作尚未完成，请稍后重试'))
    const ticket = select ? ++this.navigation : 0
    const found = this.find(path)
    if (found && !found.deferred) {
      if (select) this.activate(found)
      return found
    }
    if (select && !startup && (this.active || this.initialized)) {
      this.foreground = { key, path, ticket }
      this.callbacks.waiting?.(path)
    }
    let task = this.opening.get(key)
    if (!task) {
      const current = () => this.opening.get(key) === task
      const detached = () => found ?? { ...this.blank(), path, name: fileName(path), deferred: true }
      const load = async () => {
        if (found) return this.hydrate(found, startup, current)
        const read = this.read(path)
        const file = await (startup ? this.startupRead(read) : read)
        if (!current()) return detached()
        if (this.closing) throw Error(tr('请在关闭操作完成后重新打开'))
        const exists = this.find(file.path)
        if (exists) return exists
        const tab = { ...this.blank(), ...file, saved: file.text, name: fileName(file.path) }
        this.tabs.push(tab)
        return tab
      }
      task = load()
        .catch((error) => {
          if (!current()) return detached()
          throw error
        })
        .finally(() => {
          if (current()) this.opening.delete(key)
        })
      this.opening.set(key, task)
    }
    const t = await task.finally(() => {
      if (this.foreground?.ticket === ticket) this.stopWaiting()
    })
    if (found && !this.tabs.includes(found)) throw Error(tr('文稿已关闭或移动'))
    if (select && ticket === this.navigation && !this.closing && this.tabs.includes(t)) {
      const lone = this.active
      if (lone && !lone.path && !lone.revision) this.callbacks.beforeLeave?.(lone)
      if (lone && this.tabs.includes(lone) && this.canReplaceBlank(lone, t)) {
        this.tabs.splice(this.tabs.indexOf(lone), 1)
      }
      this.activate(t)
    } else if (this.active || this.initialized) {
      this.callbacks.tabs()
      this.remember()
    }
    return t
  }

  // Writes to a draft are ordered independently of document saves. A slow
  // write can never recreate a discarded draft after a tab has closed.
  private draft(t: Tab, remove = false) {
    clearTimeout(t.draftTimer)
    t.draftTimer = undefined
    t.retryDraft = false
    const seq = (t.queuedDraft = (t.queuedDraft ?? 0) + 1)
    // Do not retain a complete string for each queued autosnapshot while
    // storage is slow. Only the most recent state needs to reach the disk.
    const task = async () => {
      if (seq !== t.queuedDraft) return
      if (remove || (!t.unverified && !dirty(t) && t.external !== 'missing')) {
        if (t.draftCreated) {
          await call('remove_draft', { id: t.id })
          t.draftCreated = false
        }
        return
      }
      const { id, path, text, version, bom, eol } = t
      t.draftCreated = true
      await this.writeDocument('save_draft', { id, path, text, version, bom, eol })
    }
    t.serial = t.serial
      .catch(() => {})
      .then(task)
      .catch((error) => {
        // An explicit flush after a temporary disk failure should try the
        // current state again, without replaying a superseded snapshot.
        if (seq === t.queuedDraft) t.retryDraft = true
        throw error
      })
    return t.serial
  }
  flushDrafts() {
    return Promise.all(this.tabs.map((t) => (t.draftTimer || t.retryDraft ? this.draft(t) : t.serial)))
  }
  edit(t: Tab, text: string) {
    const changed = dirty(t)
    if (text === t.text) return
    t.text = text
    t.revision++
    // Bounded delay even while the user keeps typing.
    if (!t.draftTimer)
      t.draftTimer = window.setTimeout(() => run(() => this.draft(t)), text.length > 500000 ? 2700 : 950)
    clearTimeout(t.autoTimer)
    if (this.settings.autosave && t.path && dirty(t) && !t.external && !t.recovered && !t.fromHistory) {
      t.autoTimer = window.setTimeout(() => {
        if (!this.closing && !t.external && !t.fromHistory && this.settings.autosave)
          run(() => this.save(t, false, true))
      }, 2000)
    }
    if (changed !== dirty(t)) {
      this.callbacks.tabs()
      this.callbacks.state()
    }
  }
  async save(t = this.active, as = false, automatic = false): Promise<boolean> {
    if (!t || !this.tabs.includes(t)) return false
    if (t.deferred && t.path) {
      if (!as) return true
      await this.open(t.path, false)
      if (t.deferred || !this.tabs.includes(t) || this.closing) return false
    }
    if (!automatic && t === this.active) this.callbacks.beforeLeave?.(t)
    if (t.busy) {
      if (!automatic) notify(tr('文稿操作尚未完成，请稍后再保存'))
      return false
    }
    while (t.saving) {
      if (!(await t.saving)) return false
      if (!dirty(t) && !as) return true
    }
    clearTimeout(t.autoTimer)
    const task = this.saveNow(t, as, automatic).catch((e) => {
      report(e)
      return false
    })
    t.saving = task
    this.callbacks.state()
    try {
      return await task
    } finally {
      if (t.saving === task) t.saving = undefined
      this.callbacks.state()
    }
  }
  private async saveNow(t: Tab, as: boolean, automatic: boolean, overwrite = false): Promise<boolean> {
    let path = t.path
    if (as || !path) {
      const name = path ? fileName(path) : proposedName(t.text, t.name)
      path = await call<string | null>('pick_save', { name, dir: path || this.settings.root || null })
      if (!path) return false
      if (this.tabs.some((other) => other !== t && equalPath(path, other.path)))
        throw Error(tr('目标文件已在其他标签页打开，请另选文件名'))
    }
    if (!as && t.path && !dirty(t) && !t.external && !overwrite) {
      t.recovered = false
      t.fromHistory = false
      return true
    }
    const same = equalPath(path, t.path)
    const release = same ? undefined : this.reservePaths(path)
    const text = t.text
    const closingWrite = this.closeWrite.get(t)
    let result: Pick<DocFile, 'version' | 'path'>
    try {
      closingWrite?.(true)
      result = await this.writeDocument<Pick<DocFile, 'version' | 'path'>>('save_file', {
        text,
        path,
        bom: t.bom,
        eol: t.eol,
        version: same ? t.version : null,
        force: overwrite || !same,
      })
    } catch (e) {
      closingWrite?.(false)
      if (String(e) !== 'CONFLICT') throw e
      t.external ??= 'changed'
      // A delayed close request must not reopen a modal on another tab or
      // offer to overwrite using changes made after the original request.
      if (automatic || (closingWrite && this.closeWrite.get(t) !== closingWrite)) return false
      const choice = await confirmChoice(
        tr('磁盘上的文件已变化'),
        tr('为避免丢失其他程序的修改，你可以先将当前内容另存为新文件。确认覆盖将写入「{name}」。', {
          name: t.name,
        }),
        [tr('另存为'), tr('覆盖原文件'), tr('取消')],
        1,
      )
      if (choice === 0) return this.saveNow(t, true, false)
      if (choice === 1) return this.saveNow(t, false, false, true)
      return false
    } finally {
      release?.()
    }
    t.path = result.path
    t.name = fileName(result.path)
    t.version = result.version
    t.saved = text
    t.external = undefined
    t.unverified = false
    t.recovered = false
    t.fromHistory = false
    this.callbacks.tabs()
    if (!same) {
      this.callbacks.files()
      this.remember()
    }
    await this.draft(t)
    return true
  }
  async check(t = this.active, quick = false) {
    if (!t?.path || !t.version || t.saving || t.external || t.busy) return
    if (this.pendingChecks.has(t)) return this.pendingChecks.get(t)
    const { path, version } = t
    const request: Promise<void> = call<'changed' | 'missing' | 'unchanged'>('check_file', {
      path,
      version,
      quick,
    })
      .then(async (status) => {
        if (
          this.pendingChecks.get(t) === request &&
          t.path === path &&
          version === t.version &&
          !t.saving &&
          !t.busy &&
          this.tabs.includes(t)
        ) {
          const recovery = t.unverified
          t.unverified = false
          if (status === 'unchanged') {
            if (recovery && this.active === t) this.callbacks.state()
            if (recovery && !dirty(t)) await this.draft(t)
            return
          }
          t.external = status
          if (this.active === t) this.callbacks.state()
          if (status === 'missing') await this.draft(t)
        }
      })
      .finally(() => {
        if (this.pendingChecks.get(t) === request) this.pendingChecks.delete(t)
      })
    this.pendingChecks.set(t, request)
    return request
  }
  async reload(t = this.active) {
    if (!t?.path || t.saving || t.busy) return
    const { path, version, revision } = t
    if (
      dirty(t) &&
      (await confirmChoice(
        tr('重新载入文稿'),
        tr('将丢弃当前未保存的内容，读取磁盘上的版本。'),
        [tr('重新载入'), tr('取消')],
        0,
      )) !== 0
    )
      return
    if (t.busy || t.saving || !this.tabs.includes(t)) return
    t.busy = true
    try {
      const file = await this.read(path)
      if (t.revision !== revision || t.version !== version || t.path !== path || this.closing)
        throw Error(tr('文稿已更改，请重试'))
      Object.assign(t, file, {
        name: fileName(file.path),
        saved: file.text,
        recovered: false,
        fromHistory: false,
        external: undefined,
        unverified: false,
        snap: undefined,
        point: undefined,
      })
      t.revision++
      this.callbacks.reload(t)
      this.callbacks.tabs()
      await this.draft(t, true)
    } finally {
      t.busy = false
    }
  }
  async rename(path: string, name: string) {
    const tab = this.find(path)
    if (tab?.saving || tab?.loading || tab?.busy || this.closing)
      throw Error(tr('其他文稿操作尚未完成，请稍后重试'))
    const target = path.slice(0, -fileName(path).length) + name
    const other = this.find(target)
    if (other && other !== tab) throw Error(tr('目标文稿已打开'))
    const release = this.reservePaths(path, target)
    if (tab) tab.busy = true
    try {
      const result = await call<string>('rename_file', { path, name })
      const openTab = tab ?? this.find(path)
      if (openTab) {
        openTab.path = result
        openTab.name = fileName(result)
        if (dirty(openTab)) await this.draft(openTab)
      }
      this.callbacks.tabs()
      this.callbacks.files()
      this.remember()
    } finally {
      release()
      if (tab) tab.busy = false
    }
  }
  private async saveBeforeClose(t: Tab, as = false) {
    // A picker or a conflict dialog may be open as long as the user needs.
    // Only time the actual IO. After a timeout, the original save still owns
    // its snapshot and finishes independently of subsequent editor input.
    let timer: number | undefined
    const stalled = new Promise<undefined>((resolve) => {
      this.closeWrite.set(t, (busy) => {
        clearTimeout(timer)
        if (busy) timer = window.setTimeout(() => resolve(undefined), closeWriteLimit)
      })
    })
    try {
      const saved = await Promise.race([this.save(t, as), stalled])
      if (saved === undefined) notify(tr('文稿操作尚未完成，请稍后再关闭'))
      return saved && !dirty(t)
    } finally {
      this.closeWrite.delete(t)
      clearTimeout(timer)
    }
  }
  private async discardDrafts(tabs: Tab[]) {
    // On partial failure the window stays open. Requeue the current copies
    // after any in-flight deletions, including tabs whose removal succeeded.
    let failure: { error: unknown } | undefined
    const cleanup = Promise.all(
      tabs.map((t) => {
        clearTimeout(t.autoTimer)
        return this.draft(t, true)
      }),
    ).catch((error) => {
      failure = { error }
    })
    if ((await settledWithin(cleanup, closeWriteLimit)) && !failure) return true
    this.rebuildDrafts(tabs)
    if (failure) throw failure.error
    notify(tr('文稿操作尚未完成，请稍后再关闭'))
    return false
  }
  private rebuildDrafts(tabs: Tab[]) {
    for (const t of tabs) {
      if (dirty(t) || t.external === 'missing' || t.unverified) run(() => this.draft(t))
    }
  }
  async canClose(t: Tab): Promise<'keep' | 'discard' | 'cancel'> {
    if (t.busy) {
      notify(tr('文稿操作尚未完成，请稍后再关闭'))
      return 'cancel'
    }
    // A queued save may acquire the tab immediately after the pending one
    // completes. Never offer to discard while the next write is in flight.
    const saving = t.saving
    if (saving && (!(await settledWithin(saving, 1200)) || t.saving)) {
      notify(tr('文稿操作尚未完成，请稍后再关闭'))
      return 'cancel'
    }
    const pending = this.pendingChecks.get(t)
    if (pending && !dirty(t) && !t.external) {
      const finished = await settledWithin(pending, 650)
      if (!finished && this.tabs.includes(t) && !t.external) {
        // A late result must not recreate a discarded draft, or label the
        // file missing solely because the filesystem was slow.
        if (this.pendingChecks.get(t) === pending) this.pendingChecks.delete(t)
        t.unverified = true
        if (this.active === t) this.callbacks.state()
        run(() => this.draft(t))
      }
    }
    const unverified = t.unverified && !dirty(t)
    if (t.external === 'missing' || unverified) {
      this.activate(t)
      const choice = await confirmChoice(
        unverified ? tr('尚未确认原文件状态') : tr('原文件已不在磁盘上'),
        unverified
          ? tr('无法及时确认「{name}」的磁盘副本。关闭前可以先将当前内容另存为新文稿。', {
              name: t.name,
            })
          : tr('「{name}」可能仅剩编辑器中的副本。关闭前可以将它另存为新文稿。', { name: t.name }),
        [tr('另存为'), tr('丢弃副本'), tr('取消')],
        1,
      )
      if (choice === 1) return 'discard'
      return choice === 0 && (await this.saveBeforeClose(t, true)) ? 'keep' : 'cancel'
    }
    if (!dirty(t)) return 'keep'
    this.activate(t)
    const choice = await confirmChoice(
      tr('是否保存对「{name}」的更改？', { name: t.name }),
      tr('若选择不保存，本次未保存的更改和对应的恢复草稿将被丢弃。'),
      [tr('保存'), tr('不保存'), tr('取消')],
      1,
    )
    if (choice === 1) return 'discard'
    if (choice === 0 && (await this.saveBeforeClose(t))) return 'keep'
    return 'cancel'
  }
  async close(t = this.active) {
    if (!t || this.closing || !this.tabs.includes(t)) return
    if (this.active) this.callbacks.beforeLeave?.(this.active)
    // Keep the existing blank as the fallback. open() will replace it only
    // after the read succeeds, provided the user hasn't started typing.
    if (this.tabs.length > 1 && t === this.active && this.canReplaceBlank(t)) {
      const index = this.tabs.indexOf(t)
      const next = this.tabs[index + 1] ?? this.tabs[index - 1]
      if (next?.path) await this.open(next.path)
      return
    }
    this.navigation++
    this.stopWaiting()
    this.closing = true
    let pending: Tab | undefined
    try {
      if ((await this.canClose(t)) === 'cancel') return
      if (!(await this.discardDrafts([t]))) return
      const index = this.tabs.indexOf(t)
      if (index < 0) return
      if (t.path) {
        if (t.deferred && t.loading) {
          // Reopening the path must start a fresh read even if the closed
          // placeholder is still waiting on a disconnected volume.
          this.opening.delete(pathKey(t.path))
          t.loading = false
        }
        this.closed = this.closed.filter((path) => !equalPath(path, t.path)).slice(-19)
        this.closed.push(t.path)
      }
      this.tabs.splice(index, 1)
      if (this.active === t) {
        const next = this.tabs[Math.min(index, this.tabs.length - 1)]
        if (next?.deferred) pending = next
        const target = pending ? this.tabs.find((tab) => !tab.deferred) : next
        if (target) this.activate(target)
        else {
          this.active = undefined
          this.callbacks.switch(t)
        }
      } else this.callbacks.tabs()
      this.remember()
    } finally {
      this.closing = false
    }
    if (pending?.path && this.tabs.includes(pending)) await this.open(pending.path)
  }
  async quit() {
    if (this.closing) return false
    this.navigation++
    this.stopWaiting()
    if (this.active) this.callbacks.beforeLeave?.(this.active)
    this.closing = true

    try {
      for (const tab of this.tabs) {
        const choice = await this.canClose(tab)
        if (choice === 'cancel') {
          this.closing = false
          return false
        }
      }
      // A second explicit quit can proceed without the preferences if the
      // first flush never returned. Draft cleanup still has to succeed.
      if (!this.stalledPreferences) {
        const write = this.remember(true).catch(() => notify(tr('偏好设置保存失败'), true))
        if (!(await settledWithin(write, closeWriteLimit))) {
          this.stalledPreferences = true
          void write.then(() => (this.stalledPreferences = false))
          notify(tr('偏好设置保存失败'), true)
          this.closing = false
          return false
        }
      }
      if (!(await this.discardDrafts(this.tabs))) {
        this.closing = false
        return false
      }
      // Remain frozen until the OS destroys the surface.
      return true
    } catch (error) {
      this.closing = false
      throw error
    }
  }
  resume() {
    if (this.closing) this.rebuildDrafts(this.tabs)
    this.closing = false
  }
}
