import { Language, LanguageSupport, ParseContext, forceParsing, syntaxTree } from '@codemirror/language'
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view'
import { StateField, type Text, type Transaction } from '@codemirror/state'
import { Parser, Tree, type Input, type PartialParse, type TreeFragment } from '@lezer/common'
import { markdownSupport } from './language'

// Keep line numbers, not absolute offsets. Most character edits leave all
// landmarks unchanged, even if the document has tens of thousands of lines.
interface Section {
  start: number
  end: number
  kind: 'code' | 'math' | 'table'
}
interface Structure {
  sections: Section[]
  definitions: number[]
}
interface Bounds {
  from: number
  to: number
}

const large = (doc: Text) => doc.length > 120_000 || doc.lines > 5_000
const codeStart = /^ {0,3}(`{3,}|~{3,})(.*)$/
const mathStart = /^ {0,3}\$\$/
const delimiter = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*\|/
const interruptsTable = /^ {0,3}(?:#{1,6}\s|>|\$\$|`{3,}|~{3,}|[-*+]\s|\d+[.)]\s)/
const definition = /^ {0,3}\[[^\]\n]+\]:/
const plain = /^[^_*`[\\<>~|#&$=@!]*$/

function scan(doc: Text): Structure {
  const sections: Section[] = [],
    definitions: number[] = []
  let active: Section | undefined,
    fence = '',
    number = 0,
    previous = ''
  const add = (kind: Section['kind'], start: number) => {
    active = { start, end: doc.lines, kind }
    sections.push(active)
  }
  for (const line of doc.iterLines()) {
    number++
    if (active?.kind === 'code') {
      const marker = codeStart.exec(line)
      if (marker && marker[1].startsWith(fence) && !marker[2].trim()) {
        active.end = number
        active = undefined
      }
      previous = ''
      continue
    }
    if (active?.kind === 'math') {
      if (line.trimEnd().endsWith('$$')) {
        active.end = number
        active = undefined
      }
      previous = ''
      continue
    }
    if (active?.kind === 'table') {
      if (line.trim() && !interruptsTable.test(line)) continue
      active.end = number - 1
      active = undefined
    }
    const marker = codeStart.exec(line)
    if (marker && !(marker[1][0] === '`' && marker[2].includes('`'))) {
      fence = marker[1]
      add('code', number)
    } else if (mathStart.test(line)) {
      if (!line.trimStart().slice(2).trimEnd().endsWith('$$')) add('math', number)
    } else if (previous.includes('|') && delimiter.test(line)) {
      add('table', number - 1)
    } else if (definition.test(line)) definitions.push(number)
    previous = active ? '' : line
  }
  return { sections, definitions }
}

function sectionAt(index: Structure, line: number) {
  let left = 0,
    right = index.sections.length
  while (left < right) {
    const middle = (left + right) >>> 1
    const block = index.sections[middle]
    if (block.end < line) left = middle + 1
    else if (line < block.start) right = middle
    else return block
  }
  return undefined
}

function needsScan(tr: Transaction, index: Structure) {
  let changed = false
  const previous = tr.startState.doc,
    doc = tr.newDoc
  const structural = (s: string) =>
    codeStart.test(s) || mathStart.test(s) || definition.test(s) || delimiter.test(s)
  tr.changes.iterChangedRanges((a, b, c, d) => {
    if (changed) return
    const old = previous.lineAt(a),
      line = doc.lineAt(c)
    // No existing landmark can shift. Only a newly added line or its
    // immediate neighbour could open a fence, definition or table.
    if (!index.sections.length && !index.definitions.length) {
      const last = Math.min(doc.lines, doc.lineAt(d).number + 1)
      if (last - line.number > 200) {
        changed = true
        return
      }
      for (const value of doc.iterLines(line.number, last + 1)) {
        if (structural(value)) {
          changed = true
          break
        }
      }
      return
    }
    if (b > old.to || d > line.to) {
      changed = true
      return
    }
    const block = sectionAt(index, line.number)
    if (
      block &&
      (line.number === block.start ||
        line.number === block.end ||
        (block.kind === 'table' && line.number === block.start + 1))
    ) {
      changed = true
      return
    }
    if (structural(line.text) || structural(old.text)) {
      changed = true
      return
    }
    if (block?.kind === 'math' && line.text.trimEnd().endsWith('$$')) {
      changed = true
      return
    }
    if (block?.kind === 'table' && (!line.text.trim() || interruptsTable.test(line.text))) {
      changed = true
      return
    }
    if (!block && sectionAt(index, line.number - 1)?.kind === 'table') {
      changed = true
      return
    }
    if (
      line.number < doc.lines &&
      delimiter.test(doc.line(line.number + 1).text) &&
      line.text.includes('|') !== old.text.includes('|')
    )
      changed = true
  })
  return changed
}

export const structure = StateField.define<Structure | null>({
  create: (state) => (large(state.doc) ? scan(state.doc) : null),
  update(value, tr) {
    if (!tr.docChanged) return value
    if (!large(tr.newDoc)) return null
    return value && !needsScan(tr, value) ? value : scan(tr.newDoc)
  },
})

interface ParseWindow extends Bounds {
  first: number
  last: number
}
const windows = new WeakMap<Tree, ParseWindow>()
const requested = new WeakMap<Text, Bounds>()
const parser = markdownSupport.language.parser
const empty = parser.parse('')

// ParseContext carries skipped intervals forward through edits. Map the
// existing window using Lezer's fragment offsets, so repeated Enter presses
// in one paragraph don't accumulate duplicate skip intervals.
function mappedWindow(doc: Text, fragments: readonly TreeFragment[]) {
  if (!fragments.length) return
  const root = fragments[0].tree
  const prior = windows.get(root)
  if (!prior) return
  const map = (offset: number) => {
    for (const fragment of fragments) {
      const position = offset - fragment.offset
      if (fragment.tree === root && position >= fragment.from && position <= fragment.to) return position
    }
    return -1
  }
  const from = prior.from === 0 ? 0 : map(prior.from)
  const to = prior.to === root.length ? doc.length : map(prior.to)
  if (from < 0 || to <= from || to > doc.length) return
  return {
    first: doc.lineAt(from).number,
    last: to === doc.length ? doc.lines : doc.lineAt(to - 1).number,
  }
}

function ranges(doc: Text, index: Structure, first: number, last: number) {
  const top = sectionAt(index, first)
  const bottom = sectionAt(index, last)
  const parts: Bounds[] = []
  const padding = (section: Section) => (section.kind === 'table' ? 2 : 1)
  if (top) {
    if (first <= top.start + padding(top) || top.end - top.start < 400) first = top.start
    else
      parts.push({ from: doc.line(top.start).from, to: doc.line(top.start + padding(top) - 1).to + 1 })
  }
  if (bottom && (bottom.end - last <= 1 || bottom.end - bottom.start < 400)) last = bottom.end
  const to = Math.min(doc.length, doc.line(last).to + 1)
  parts.push({ from: doc.line(first).from, to })
  if (bottom && bottom.end > last && doc.line(bottom.end).from < doc.length)
    parts.push({ from: doc.line(bottom.end).from, to: doc.line(bottom.end).to })
  return parts
}

/**
 * Run Lezer's normal Markdown and embedded-code grammars on a padded window.
 * Parsing non-contiguous ranges preserves the real opening / closing fences
 * and table delimiters without building syntax nodes for every offscreen row.
 * The returned tree keeps absolute document coordinates.
 */
class ManuscriptParser extends Parser {
  createParse(
    input: Input,
    fragments: readonly TreeFragment[],
    inputRanges: readonly Bounds[],
  ): PartialParse {
    const context = ParseContext.get()
    const index = context?.state.field(structure, false)
    if (!index || !context || input.length !== context.state.doc.length)
      return parser.startParse(
        input,
        fragments.length && windows.has(fragments[0].tree) ? [] : fragments,
        inputRanges,
      )
    const doc = context.state.doc
    const explicit = requested.get(doc)
    const area = explicit || context.viewport
    let low = doc.lineAt(area.from).number,
      high = doc.lineAt(area.to).number
    // The initial viewport of a large paste can span the entire insertion.
    // A measured viewport, including tall collapsed blocks, is authoritative.
    if (!explicit && high - low > 800) low = high = doc.lineAt(context.state.selection.main.head).number
    const previous = mappedWindow(doc, fragments)
    let first = Math.max(1, low - 85),
      last = Math.min(doc.lines, high + 85)
    if (
      previous &&
      low >= previous.first &&
      high <= previous.last &&
      previous.last - previous.first <= high - low + 480
    ) {
      first = previous.first
      last = previous.last
    } else {
      while (first > 1 && first > low - 130 && doc.line(first - 1).length > 0) first--
      while (last < doc.lines && last < high + 130 && doc.line(last).length > 0) last++
      if (first > 1) context.skipUntilInView(0, doc.line(first).from)
      if (last < doc.lines) context.skipUntilInView(doc.line(last + 1).from, doc.length)
    }
    const window = {
      first,
      last,
      from: doc.line(first).from,
      to: Math.min(doc.length, doc.line(last).to + 1),
    }
    return {
      parsedPos: 0,
      stoppedAt: null,
      stopAt() {
        /* One bounded pass covers the viewport. */
      },
      advance() {
        let root: Tree
        const single = doc.lines === 1 ? doc.line(1).text : ''
        if (
          single &&
          plain.test(single) &&
          !/^ {0,3}(?:[-+]|\d+[.)]| {4}|\t)/.test(single) &&
          !single.includes('www.') &&
          !single.includes('://')
        ) {
          root = new Tree(empty.type, [], [], input.length)
        } else {
          const spans = ranges(doc, index, first, last)
          const local = parser.parse(
            input,
            spans.length === 1 && previous?.first === first && previous.last === last ? fragments : [],
            spans,
          )
          const offset = spans[0].from
          root = new Tree(
            local.type,
            local.children,
            local.positions.map((p) => p + offset),
            input.length,
            local.propValues,
          )
        }
        windows.set(root, window)
        return root
      },
    }
  }
}

export const documentMarkdown = new LanguageSupport(
  new Language(markdownSupport.language.data, new ManuscriptParser(), [], 'markdown'),
  markdownSupport.support,
)

// The normal language worker is idle-scheduled. After a large jump, make
// sure the newly exposed paragraph is ready to edit before the next frame.
export const refreshWindow = ViewPlugin.fromClass(
  class {
    private scheduled = false
    private closed = false
    constructor(view: EditorView) {
      this.refresh(view)
    }
    update(update: ViewUpdate) {
      if (update.viewportChanged || update.docChanged || update.selectionSet) this.refresh(update.view)
    }
    private refresh(view: EditorView) {
      if (this.scheduled || !view.state.field(structure, false)) return
      const current = windows.get(syntaxTree(view.state))
      const doc = view.state.doc
      if (
        !current ||
        (current.first <= doc.lineAt(view.viewport.from).number &&
          current.last >= doc.lineAt(view.viewport.to).number)
      )
        return
      this.scheduled = true
      queueMicrotask(() => {
        this.scheduled = false
        if (this.closed || !view.dom.isConnected || view.state.doc !== doc || view.compositionStarted)
          return
        const { from, to } = view.viewport
        requested.set(doc, { from, to })
        try {
          forceParsing(view, to, 10)
        } finally {
          requested.delete(doc)
        }
      })
    }
    destroy() {
      this.closed = true
    }
  },
)
