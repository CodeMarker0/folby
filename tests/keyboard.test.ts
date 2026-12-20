// @vitest-environment jsdom
import { it, expect } from 'vitest'
import { shortcut, hint, isPreedit } from '../src/keyboard'
function press(key: string, options: KeyboardEventInit = {}) {
  return new KeyboardEvent('keydown', { key, code: 'Key' + key.toUpperCase(), ...options })
}
it('uses macOS modifiers consistently, including Option-modified characters', () => {
  expect(hint('Ctrl + Shift + G', true)).toBe('⇧⌘G')
  expect(hint('Ctrl H', true)).toBe('⌥⌘F')
  expect(hint('Ctrl P', true)).toBe('⌥⌘P')
  expect(hint('Ctrl Alt P', true)).toBe('⌘P')
  expect(hint('Ctrl S', false)).toBe('Ctrl S')
  expect(shortcut(press('π', { metaKey: true, altKey: true, code: 'KeyP' }), true)).toBe('c-p')
  expect(shortcut(press('ƒ', { metaKey: true, altKey: true, code: 'KeyF' }), true)).toBe('c-h')
  expect(shortcut(press('p', { metaKey: true }), true)).toBe('c-a-p')
  expect(shortcut(press('h', { metaKey: true }), true)).toBe('')
  expect(shortcut(press('s', { ctrlKey: true }), true)).toBe('')
  expect(shortcut(press('s', { ctrlKey: true, shiftKey: true }), false)).toBe('c-s-s')
})
it('does not dispatch a shortcut while TSF or IBus is composing', () => {
  expect(shortcut(press('s', { ctrlKey: true, isComposing: true }), false)).toBe('')
  expect(isPreedit(press('Process'))).toBe(true)
  const e = press('Enter')
  Object.defineProperty(e, 'keyCode', { value: 229 })
  expect(isPreedit(e)).toBe(true)
})
