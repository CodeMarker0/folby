import { describe, expect, it } from 'vitest'
import { EditorState } from '@codemirror/state'
import { languages } from '@codemirror/language-data'
import {
  codeGrammar,
  codeLanguage,
  languageChoices,
  languageLabel,
  languageToken,
} from '../src/code-languages'
import { changeLanguage, languageRange, typedLanguage } from '../src/editor/code-language-range'
import { markdownSupport } from '../src/editor/language'
import { highlight } from '../src/publish/highlight'

function state(doc: string, anchor = doc.length) {
  return EditorState.create({ doc, selection: { anchor }, extensions: [markdownSupport] })
}

describe('code language catalogue', () => {
  it('resolves every menu choice to one loadable grammar or an explicit non-code mode', async () => {
    const choices = languageChoices('')
    expect(choices).toHaveLength(languages.length + 2)
    expect(new Set(choices.map((c) => c.id)).size).toBe(choices.length)
    const loaded = new Set()
    for (const { id, name } of choices) {
      expect(languageLabel(id)).toBe(name)
      const grammar = codeGrammar(id)
      if (!id || id === 'mermaid') {
        expect(grammar).toBeNull()
        continue
      }
      expect(id).toMatch(languageToken)
      expect(grammar?.name, id).toBe(name)
      const support = await grammar!.load()
      expect(support.language.parser.parse('x = 1\n').length, id).toBe(6)
      loaded.add(grammar)
    }
    expect(loaded).toEqual(new Set(languages))
  }, 30000)

  it.each([
    ['PY', 'Python'],
    ['python3', 'Python'],
    ['rs', 'Rust'],
    ['js', 'JavaScript'],
    ['cjs', 'JavaScript'],
    ['TS', 'TypeScript'],
    ['tsx', 'TSX'],
    ['md', 'Markdown'],
    ['c++', 'C++'],
    ['c#', 'C#'],
    ['sh', 'Shell'],
    ['zsh', 'Shell'],
    ['ps1', 'PowerShell'],
    ['json5', 'JSON'],
    ['yml', 'YAML'],
    ['objC', 'Objective-C'],
    ['kt', 'Kotlin'],
    ['rb', 'Ruby'],
    ['mmd', 'Mermaid'],
    ['txt', '纯文本'],
  ])('ranks the exact %s alias first', (alias, name) => {
    expect(languageChoices(alias)[0].name).toBe(name)
    expect(languageLabel(alias)).toBe(name)
  })

  it('does not mistake custom tags for embedded languages', () => {
    for (const token of [
      'my-python-backend',
      'javascriptish',
      'html-test',
      'NO_SUCH',
      '__proto__',
      'constructor',
      'm',
    ]) {
      expect(codeLanguage(token)).toBeUndefined()
      expect(codeGrammar(token)).toBeNull()
      expect(languageLabel(token)).toBe(token)
    }
    expect(languageChoices('my-schema', true)).toEqual([
      expect.objectContaining({ id: 'my-schema', custom: true }),
    ])
    expect(languageChoices('<script>', true)).toEqual([])
    expect(languageChoices('py')).toContainEqual({ id: 'python', name: 'Python' })
    expect(codeGrammar('text')).toBeNull()
  })
})

describe('language edits', () => {
  it.each([
    ['~~~py', '~~~rust'],
    ['  ~~~~  python   linenos=1  ', '  ~~~~  rust   linenos=1  '],
    ['~~~  {#src}', '~~~  rust {#src}'],
    ['~~~ title=demo', '~~~ rust title=demo'],
    ['~~~    ', '~~~    rust'],
    ['> ~~~py opts', '> ~~~rust opts'],
  ])('keeps the exact marker, padding, options and body of %s', (header, want) => {
    const extra = '\n代码 | ✅\n~~~~\n\n后文'
    const s = state(header + extra)
    const range = languageRange(s, header.indexOf('~'))!
    expect(range).toBeDefined()
    const changed = s.update({ changes: changeLanguage(range, 'rust') }).state
    expect(changed.doc.toString()).toBe(want + extra)
  })

  it('clears only the selected token and rejects malformed picker data', () => {
    for (const [text, want] of [
      ['~~~py', '~~~'],
      ['~~~py  title', '~~~text  title'],
    ]) {
      const s = state(text)
      const range = languageRange(s, 0)!
      expect(s.update({ changes: changeLanguage(range, '') }).state.doc.toString()).toBe(want)
      expect(changeLanguage(range, 'py')).toBeUndefined()
      for (const bad of ['rust\n# heading', 'x '.repeat(10), 'x'.repeat(33), '<img>', '~~~'])
        expect(changeLanguage(range, bad)).toBeUndefined()
    }
  })

  it('only suggests at the end of a parser-confirmed opening identifier', () => {
    expect(typedLanguage(state('文本\n\n  ~~~  py'))?.token).toBe('py')
    expect(typedLanguage(state('~~~py info', 5))?.token).toBe('py')
    for (const raw of [
      '~~~',
      '一行 ~~~py',
      '    ~~~py',
      '~~~py opts',
      '~~~~md\n~~~py',
      '~~~js\n~~~/',
      '<!--\n~~~py',
    ]) {
      expect(typedLanguage(state(raw)), raw).toBeUndefined()
    }
    expect(typedLanguage(state('~~~python', 5))).toBeUndefined()
    expect(languageRange(state('~~~js\nx\n~~~'), 8)).toBeUndefined()
  })
})

describe('offline code rendering', () => {
  it.each([
    ['py', 'def go(): pass'],
    ['rs', 'fn main() {}'],
    ['cjs', 'const n = 0'],
    ['ts', 'interface T {}'],
    ['ps1', 'function Write-Note {}'],
    ['zsh', 'if true; then echo hello; fi'],
    ['cs', 'class C {}'],
  ])('recognises %s in exported code', (id, body) => {
    expect(highlight(body, id)).toContain('class="hljs-')
  })
  it('leaves plain text, diagrams, unknown names and overlong snippets for escaped fallback', () => {
    for (const id of ['plaintext', 'text', 'mermaid', 'mmd', 'custom-script'])
      expect(highlight('<img src=x>', id)).toBe('')
    expect(highlight('x'.repeat(131073), 'py')).toBe('')
  })
})
