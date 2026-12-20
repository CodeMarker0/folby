import { shortcut } from '../keyboard'
import type { EditorCommand } from './types'

const commands = new Map<string, EditorCommand>([
  ['c-z', 'undo'],
  ['c-s-z', 'redo'],
  ['c-y', 'redo'],
  ['c-b', 'bold'],
  ['c-i', 'italic'],
  ['c-u', 'underline'],
  ['c-k', 'link'],
  ['c-`', 'code'],
  ['c-f', 'find'],
  ['c-h', 'replace'],
  ['c-0', 'paragraph'],
  ['c-1', 'h1'],
  ['c-2', 'h2'],
  ['c-3', 'h3'],
  ['c-4', 'h4'],
  ['c-5', 'h5'],
  ['c-6', 'h6'],
  ['c-s-7', 'ordered'],
  ['c-s-8', 'bullet'],
  ['c-s-9', 'task'],
  ['c-[', 'outdent'],
  ['c-]', 'indent'],
])

// CodeMirror first tries the literal character without Shift. For example,
// a lower-case "z" reported with Shift held can trigger undo before redo.
// Check actual modifiers first, including Caps Lock and Chinese punctuation.
export function editorShortcut(event: KeyboardEvent) {
  const key = shortcut(event)
  if (!key || (event.altKey && key !== 'c-h')) return
  const command = commands.get(key)
  if (command) return command
  if (!/^c-(s-)?/.test(key) || event.altKey) return
  const digit = /^Digit(\d)$/.exec(event.code)
  const letter = /^Key([A-Z])$/.exec(event.code)
  const punct: Record<string, string> = { Backquote: '`', BracketLeft: '[', BracketRight: ']' }
  const fallback =
    digit?.[1] ??
    punct[event.code] ??
    (letter && !/^[a-z]$/i.test(event.key) ? letter[1].toLowerCase() : '')
  return fallback ? commands.get((event.shiftKey ? 'c-s-' : 'c-') + fallback) : undefined
}
