// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { checkSource, isDiagramLanguage } from '../src/diagrams/limits'
import { sanitizeDiagram } from '../src/diagrams/sanitize'

const xml = (body: string, box = '0 0 100 50') =>
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + box + '">' + body + '</svg>'

describe('diagram source and resource boundaries', () => {
  it('recognizes only exact Mermaid fence aliases', () => {
    expect(isDiagramLanguage('Mermaid')).toBe(true)
    expect(isDiagramLanguage('mmd title')).toBe(true)
    expect(isDiagramLanguage('mermaid-js')).toBe(false)
    expect(isDiagramLanguage('javascript mermaid')).toBe(false)
  })
  it.each([
    'flowchart TD\nA-->B\nclick A "https://example.invalid"',
    '%%{init: { "securityLevel":"loose" }}%%\ngraph LR\nA-->B',
    '---\nconfig: { theme: dark }\n---\nflowchart LR\nA-->B',
    'flowchart LR\nA[<img src="remote"/>]',
    'flowchart LR\nA@{img:"https://example.invalid"}',
    'flowchart LR\nstyle A fill:url(//example.invalid/image)',
    'flowchart LR\n' + 'a'.repeat(1100),
    'flowchart LR\n' + 'a\n'.repeat(220),
    'flowchart LR\n' + ('a'.repeat(200) + '\n').repeat(60),
    'unknownDiagram\nA-->B',
  ])('rejects unsupported configuration, resource references or excessive input %#', (source) => {
    expect(() => checkSource(source)).toThrow()
  })
  it('permits ordinary labels in multiple scripts and both graph keywords', () => {
    for (const source of [
      'flowchart LR\nA[开始] --> B[終了]',
      '%% a comment\ngraph TD\nA-->B',
      'classDiagram\nUser --> Team',
    ])
      expect(() => checkSource(source)).not.toThrow()
  })
})

describe('static SVG reconstruction', () => {
  it('preserves only safe geometry and text and is idempotent', () => {
    const safe = sanitizeDiagram(
      xml(
        '<g class="node" transform="translate(5,10)" id="test"><rect fill="#ffff00" height="20" width="80" style="stroke:red"/><text xml:space="preserve">日 &amp; 月</text></g>',
      ),
    )
    expect(safe).toContain('viewBox="0 0 100 50"')
    expect(safe).toContain('translate(5,10)')
    expect(safe).toContain('日 &amp; 月')
    expect(safe).not.toMatch(/style=|class=|\bid=/i)
    expect(sanitizeDiagram(safe)).toBe(safe)
  })
  it.each([
    '<svg/>',
    '<!DOCTYPE svg>' + xml(''),
    xml('<script>alert(1)</script>'),
    xml('<foreignObject>HTML</foreignObject>'),
    xml('<use href="#thing"/>'),
    xml('<a href="https://example.invalid"/>'),
    xml('<image href="data:image/png;base64,x"/>'),
    xml('<g onload="alert(1)"/>'),
    xml('<style>@import "remote";</style>'),
    xml('<g style="fill:url(https://example.invalid)"/>'),
    xml('<rect fill="url(#reference)"/>'),
    xml('<animate attributeName="href"/>'),
    xml('<text xmlns="http://www.w3.org/1999/xhtml">x</text>'),
    xml('<g>'.repeat(44) + '</g>'.repeat(44)),
    xml('<path/>'.repeat(3501)),
    xml('', '0 0 Infinity 1'),
    xml('', '0 0 0 50'),
    xml('', '0 0 10000 10000'),
  ])('rejects active, malformed or excessive SVG %#', (invalid) => {
    expect(() => sanitizeDiagram(invalid)).toThrow()
  })
})
