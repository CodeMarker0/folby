// @vitest-environment jsdom
import { it, expect } from 'vitest'
import { shortcut, hint, isPreedit } from '../src/keyboard'
function press(key: string, options: KeyboardEventInit = {}) {
  return new KeyboardEvent('keydown', { key, code: 'Key' + key.toUpperCase(), ...options })
}
it('uses macOS modifiers consistently, including Option-modified characters', () => {
  expect(hint('Ctrl + Shift + G', true)).toBe('⇧⌘G')
  expect(hint('Ctrl H', true)).toBe('⌥⌘F')
  expect(hint('Ctrl P', true)).toBe('⌘P')
  expect(hint('Ctrl Q', true)).toBe('⌃Q')
  expect(hint('Ctrl Alt P', true)).toBe('⌥⌘P')
  expect(hint('Ctrl S', false)).toBe('Ctrl S')
  expect(shortcut(press('π', { metaKey: true, altKey: true, code: 'KeyP' }), true)).toBe('c-a-p')
  expect(shortcut(press('ƒ', { metaKey: true, altKey: true, code: 'KeyF' }), true)).toBe('c-h')
  expect(shortcut(press('p', { metaKey: true }), true)).toBe('c-p')
  expect(shortcut(press('q', { metaKey: true }), true)).toBe('')
  for (const apple of [true, false]) {
    expect(shortcut(press('p', { ctrlKey: true }), apple)).toBe('c-p')
    expect(shortcut(press('q', { ctrlKey: true }), apple)).toBe('c-q')
  }
  expect(shortcut(press('h', { metaKey: true }), true)).toBe('')
  expect(shortcut(press('s', { ctrlKey: true }), true)).toBe('')
  expect(shortcut(press('s', { ctrlKey: true, shiftKey: true }), false)).toBe('c-s-s')
})
it('keeps print and quick open available on non-Latin layouts without stealing other letters', () => {
  expect(shortcut(press('з', { code: 'KeyP', ctrlKey: true }), false)).toBe('c-p')
  expect(shortcut(press('й', { code: 'KeyQ', ctrlKey: true }), false)).toBe('c-q')
  expect(shortcut(press('a', { code: 'KeyQ', ctrlKey: true }), false)).toBe('c-a')
  expect(shortcut(press('q', { ctrlKey: true, isComposing: true }), false)).toBe('')
  expect(shortcut(press('p', { ctrlKey: true, isComposing: true }), false)).toBe('')
})

it('maps slash across layouts and keeps the legacy source shortcut', () => {
  expect(hint('Ctrl + /', true)).toBe('⌘/')
  for (const key of ['/', '、', '／', 'Unidentified']) {
    expect(shortcut(press(key, { code: 'Slash', ctrlKey: true }), false)).toBe('c-/')
  }
  expect(shortcut(press('/', { code: 'Slash', metaKey: true }), true)).toBe('c-/')
  expect(shortcut(press('Divide', { code: 'NumpadDivide', ctrlKey: true }), false)).toBe('c-/')
  expect(shortcut(press('-', { code: 'Slash', ctrlKey: true }), false)).toBe('c--')
  expect(shortcut(press('e', { ctrlKey: true }), false)).toBe('c-e')
  expect(shortcut(press('/', { code: 'Slash' }), false)).toBe('/')
  expect(shortcut(press('/', { ctrlKey: true, isComposing: true }), false)).toBe('')
  expect(shortcut(press('?', { code: 'Slash', shiftKey: true, ctrlKey: true }), false)).not.toBe('c-/')
})

it('does not dispatch a shortcut while TSF or IBus is composing', () => {
  expect(shortcut(press('s', { ctrlKey: true, isComposing: true }), false)).toBe('')
  expect(isPreedit(press('Process'))).toBe(true)
  const e = press('Enter')
  Object.defineProperty(e, 'keyCode', { value: 229 })
  expect(isPreedit(e)).toBe(true)
})
