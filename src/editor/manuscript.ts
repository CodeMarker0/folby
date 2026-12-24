import { Language, LanguageSupport, ParseContext, forceParsing, syntaxTree } from '@codemirror/language'
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view'
import { StateField, type Text, type Transaction } from '@codemirror/state'
import { Parser, Tree, type Input, type PartialParse, type TreeFragment } from '@lezer/common'
import { parser as markdown } from '@lezer/markdown'
import { markdownSupport } from './language'

// Keep line numbers, not absolute offsets. Most character edits leave all
// landmarks unchanged, even if the document has tens of thousands of lines.
interface Section {
  start: number
  end: number
  kind: 'code' | 'math' | 'table' | 'comment' | 'rawHtml'
}
interface Structure {
  sections: Section[]
  definitions: number[]
  htmlContexts: Map<number, number>
}
interface Bounds {
  from: number
  to: number
}

const large = (doc: Text) => doc.length > 120_000 || doc.lines > 5_000
const codeStart = /^ {0,3}(`{3,}|~{3,})(.*)$/
const mathStart = /^ {0,3}\$\$/
const htmlStart = /^ {0,3}<(?:!--|(?:script|pre|style|textarea)(?:\s|>|$))/i
const htmlEnd = { comment: /-->/, rawHtml: /<\/(?:script|pre|style|textarea)>/i }
const lookBehind = 32
const delimiter = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*\|/
const afterTable = /^ {0,3}(?:#{1,6}\s|>|\$\$|`{3,}|~{3,}|[-*+]\s|\d+[.)]\s)/
const interruptsTable = (line: string) => afterTable.test(line) || htmlStart.test(line)
const definition = /^ {0,3}\[[^\]\n]+\]:/
const plain = /^[^_*`[\\<>~|#&$=@!]*$/

// A literal opener inside raw HTML or a nested list must not turn the rest
// of the manuscript into a comment. Ask the block grammar about just the
// candidate and its local context, excluding earlier indexed fences.
function rootHtmlBlock(doc: Text, number: number, first: number) {
  const row = doc.line(number)
  const match = htmlStart.exec(row.text)
  if (!match) return false
  const min = Math.max(0, row.from - 8192)
  const start = doc.line(Math.max(first, min ? doc.lineAt(min).number + 1 : 1)).from
  const marker = row.from + match[0].indexOf('<')
  const source = doc.sliceString(start, row.from + match[0].length)
  const block = markdown.parse(source).topNode.lastChild
  return (block?.name === 'CommentBlock' || block?.name === 'HTMLBlock') && block.from === marker - start
}

function scan(doc: Text): Structure {
  const htmlContexts = new Map<number, number>()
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
    if (active?.kind === 'comment' || active?.kind === 'rawHtml') {
      if (htmlEnd[active.kind].test(line)) {
        active.end = number
        active = undefined
      }
      previous = ''
      continue
    }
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
      if (line.trim() && !interruptsTable(line)) continue
      active.end = number - 1
      active = undefined
    }
    const marker = codeStart.exec(line)
    if (marker && !(marker[1][0] === '`' && marker[2].includes('`'))) {
      fence = marker[1]
      add('code', number)
    } else if (mathStart.test(line)) {
      if (!line.trimStart().slice(2).trimEnd().endsWith('$$')) add('math', number)
    } else if (htmlStart.test(line)) {
      const kind = line.trimStart().startsWith('<!--') ? 'comment' : 'rawHtml'
      if (!htmlEnd[kind].test(line)) {
        const first = Math.max(number - lookBehind, (sections.at(-1)?.end ?? 0) + 1)
        htmlContexts.set(number, first)
        if (rootHtmlBlock(doc, number, first)) add(kind, number)
      }
      previous = ''
      continue
    } else if (previous.includes('|') && delimiter.test(line)) {
      add('table', number - 1)
    } else if (definition.test(line)) definitions.push(number)
    previous = active ? '' : line
  }
  return { sections, definitions, htmlContexts }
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
    codeStart.test(s) ||
    mathStart.test(s) ||
    htmlStart.test(s) ||
    definition.test(s) ||
    delimiter.test(s)
  tr.changes.iterChangedRanges((a, b, c, d) => {
    if (changed) return
    const old = previous.lineAt(a),
      line = doc.lineAt(c)
    // No existing landmark can shift. Only a newly added line or its
    // immediate neighbour could open a fence, comment, definition or table.
    if (!index.sections.length && !index.definitions.length && !index.htmlContexts.size) {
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
    if (block?.kind === 'comment' || block?.kind === 'rawHtml') {
      changed = htmlEnd[block.kind].test(line.text)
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
    if (index.htmlContexts.size) {
      for (let n = line.number + 1; n <= line.number + lookBehind; n++) {
        const first = index.htmlContexts.get(n)
        if (!first || first > line.number) continue
        const kind = sectionAt(index, n)?.kind
        if (rootHtmlBlock(doc, n, first) !== (kind === 'comment' || kind === 'rawHtml')) {
          changed = true
          return
        }
      }
    }
    if (block?.kind === 'table' && (!line.text.trim() || interruptsTable(line.text))) {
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
    }
    // A transient viewport can consume a skip and then return to the old
    // window before the idle parser runs. Re-arm any missing boundary.
    if (first > 1 && (first !== previous?.first || fragments[0].from > 0))
      context.skipUntilInView(0, doc.line(first).from)
    if (last < doc.lines && (last !== previous?.last || fragments[fragments.length - 1].to < doc.length))
      context.skipUntilInView(doc.line(last + 1).from, doc.length)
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
      if (update.viewportChanged || update.docChanged || update.selectionSet)
        this.refresh(update.view, update.selectionSet)
    }
    private refresh(view: EditorView, selection = false) {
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
      const parse = () => {
        this.scheduled = false
        if (this.closed || !view.dom.isConnected || view.compositionStarted) return
        const { from, to } = view.viewport
        const doc = view.state.doc
        const active = windows.get(syntaxTree(view.state))
        if (!active || (from >= active.from && to <= active.to)) return
        const scroller = view.scrollDOM
        const scrollTop = scroller.scrollTop
        const offset = scrollTop - view.documentPadding.top
        const anchor =
          !selection && offset > 0 && from < active.to && to > active.from
            ? view.viewportLineBlocks.find(
                (block) => block.bottom > offset && block.from >= active.from && block.from < active.to,
              )
            : undefined
        requested.set(doc, { from, to })
        try {
          // Consume skips on both sides. The explicit viewport still
          // bounds the actual parse, including while scrolling backwards.
          forceParsing(view, doc.length, 10)
        } finally {
          requested.delete(doc)
        }
        // The replaced tables above the viewport revert to plain text
        // estimates. Anchor to a block shared by both rendered windows.
        if (anchor) {
          const delta = view.lineBlockAt(anchor.from).top - anchor.top
          if (Math.abs(delta) > 1) {
            // The browser may have clamped scrollTop to the new document end.
            scroller.scrollTop = scrollTop + delta
            // If the old block fell out of the DOM, measure the corrected
            // viewport now so the browser never paints an empty spacer.
            if (anchor.from < view.viewport.from || anchor.from > view.viewport.to) {
              view.lineBlockAtHeight(offset + delta)
              scroller.scrollTop = scrollTop + view.lineBlockAt(anchor.from).top - anchor.top
            }
          }
        }
      }
      if (selection) queueMicrotask(parse)
      else view.requestMeasure({ read: () => queueMicrotask(parse) })
    }
    destroy() {
      this.closed = true
    }
  },
)
