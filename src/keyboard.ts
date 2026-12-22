export const mac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
export const windows = typeof navigator !== 'undefined' && /Win/.test(navigator.platform)
export function isPreedit(event: KeyboardEvent) {
  // IME activation & confirmation can straddle compositionstart/end.
  return event.isComposing || event.keyCode === 229 || event.key === 'Process'
}
export const nativeKey = {
  'c-n': 'new',
  'c-o': 'open',
  'c-s-o': 'open-folder',
  'c-s': 'save',
  'c-s-s': 'save-as',
  'c-w': 'close-tab',
  'c-p': 'print',
  'c-,': 'preferences',
} as const
export type NativeCommand = (typeof nativeKey)[keyof typeof nativeKey] | 'about'

export function hint(keys: string, apple = mac) {
  if (!apple || !keys) return keys
  const compact = keys
    .replace(/\s*\+\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (compact === 'Ctrl Q') return '⌃Q'
  if (compact === 'Ctrl H') return '⌥⌘F'
  if (compact === 'Ctrl Tab') return '⌃⇥'
  if (compact === 'Ctrl Shift Tab') return '⌃⇧⇥'
  const parts = compact.split(' ')
  return (
    (parts.includes('Alt') ? '⌥' : '') +
    (parts.includes('Shift') ? '⇧' : '') +
    (parts.includes('Ctrl') ? '⌘' : '') +
    parts.filter((s) => !['Alt', 'Shift', 'Ctrl'].includes(s)).join(' ')
  )
}

export function shortcut(e: KeyboardEvent, apple = mac) {
  if (isPreedit(e)) return ''
  // Use physical letter codes with Option (e.key is often an accented symbol).
  const letter = e.key.toLowerCase()
  const nonLatinShortcut =
    (e.ctrlKey || e.metaKey) && !/^[a-z]$/.test(letter) && /^Key[PQ]$/.test(e.code)
  const key =
    (apple && e.metaKey && /^Key[A-Z]$/.test(e.code)) || nonLatinShortcut
      ? e.code.slice(3).toLowerCase()
      : letter
  if (apple && e.ctrlKey && !e.metaKey && !['tab', 'q', 'p'].includes(key)) return ''
  if (apple && e.metaKey && key === 'q') return ''
  if (e.getModifierState('AltGraph')) return ''
  const ctrl = e.ctrlKey || e.metaKey
  // Some CJK layouts send full-width punctuation or a missing key value.
  // Respect other layouts when this physical key means e.g. minus.
  if (
    ctrl &&
    !e.altKey &&
    !e.shiftKey &&
    (e.code === 'NumpadDivide' || (e.code === 'Slash' && ['', 'unidentified', '、', '／'].includes(key)))
  )
    return 'c-/'
  const prefix = (ctrl ? 'c-' : '') + (e.altKey ? 'a-' : '') + (e.shiftKey ? 's-' : '')
  const combination = prefix + key
  if (apple) {
    if (combination === 'c-a-f') return 'c-h'
    if (combination === 'c-h') return ''
    if (e.metaKey && e.shiftKey && e.code === 'BracketLeft') return 'c-s-tab'
    if (e.metaKey && e.shiftKey && e.code === 'BracketRight') return 'c-tab'
  }
  return combination
}
