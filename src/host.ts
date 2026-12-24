import { invoke, isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'

import { translateNativeError } from './locales/native'
import { getLocale, t } from './i18n'
import type { Session, Tab } from './session'
import type { Entry } from './document'
import type { Action } from './ui'

// The Pages build replaces this module at resolution time. Only the desktop
// development server is allowed to import the in-memory test adapter.
export interface BrowserFeatures {
  attach(session: Session, open: () => Promise<void>, refresh: () => Promise<void>): void
  translate(): void
  markdown(tab: Tab): Action
  image(src: string): Promise<Blob | undefined>
  remove(session: Session, entry: Entry): Action
  example(guide: boolean): string
}
export const browser: BrowserFeatures | undefined = undefined
export const runtime = isTauri() ? 'desktop' : import.meta.env.DEV ? 'dev' : 'unavailable'
const localized = new Set([
  'pick',
  'pick_save',
  'pick_image',
  'publish_html',
  'export_pdf',
  'starter_folder',
  'set_native_locale',
])
export const desktop = runtime === 'desktop'
export const win = desktop ? getCurrentWindow() : undefined

export async function call<T = void>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  if (localized.has(name)) args = { ...args, locale: getLocale() }
  if (import.meta.env.DEV && runtime === 'dev') {
    const dev = await import('../tests/devHost')
    return dev.dispatch(name, args) as T
  }
  return nativeCall<T>(name, args)
}

export function callRaw<T = void>(
  name: 'supports_binary_write' | 'save_file_bytes' | 'save_draft_bytes',
  bytes: Uint8Array,
) {
  return nativeCall<T>(name, bytes)
}

async function nativeCall<T>(name: string, args: Record<string, unknown> | Uint8Array): Promise<T> {
  try {
    return await invoke<T>(name, args)
  } catch (e) {
    throw typeof e === 'string' ? translateNativeError(e, t) : e
  }
}
