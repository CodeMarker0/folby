import { t } from '../i18n'
import { syntaxTree } from '@codemirror/language'
import { searchPanelOpen } from '@codemirror/search'
import {
  RangeSet,
  StateField,
  type EditorState,
  type Range,
  type Text,
  type Transaction,
} from '@codemirror/state'
import {
  Decoration,
  EditorView,
  GutterMarker,
  ViewPlugin,
  lineNumberMarkers,
  type DecorationSet,
  type ViewUpdate,
  type WidgetType,
} from '@codemirror/view'
import { IterMode, type SyntaxNode, type Tree } from '@lezer/common'
import { hint } from '../keyboard'
import { cellEdit, highlightTableMatch, TableWidget } from './table'
import { searchPreview } from './search'
import { isDiagramLanguage, limits } from '../diagrams'
import { DiagramWidget, showRenderedDiagram } from './diagram'
import { imeActive } from './composition'
import { longLines } from './long-lines'
import { metadataEnd } from './metadata'
import { structure } from './manuscript'
import { labelKey, referenceContext, references } from './references'
import { editorOptions } from './types'
import './code-lines.css'
import {
  BulletWidget,
  CodeHeader,
  FormulaWidget,
  ImageWidget,
  MetadataWidget,
  RuleWidget,
  TaskWidget,
} from './widgets'

type Ranges = Range<Decoration>[]
const hidden = Decoration.replace({})
const marker = Decoration.mark({ class: 'qy-marker' })
const noBlockWidgets = new WeakSet<Tree>()
const blockHints = new WeakMap<Text, boolean>()
const blockHeights = new WeakMap<Text, Map<number, number>>()
const blockStart =
  /^[ \t]*(?:\$\$|(?:\|[ \t]*)?:?-+:?[ \t]*\||(?:\x60{3,}|~{3,})[ \t]*(?:mermaid|mmd)(?:\s|$))/im
const inlineTypes: Record<string, string> = {
  StrongEmphasis: 'qy-strong',
  Emphasis: 'qy-em',
  Highlight: 'qy-highlight',
  Strikethrough: 'qy-strike',
  InlineCode: 'qy-inline-code',
  Underline: 'qy-underline',
}

function touches(state: EditorState, from: number, to: number) {
  if (state.field(searchPreview, false) && searchPanelOpen(state)) return false
  const selection = state.selection.main
  return (
    (selection.head > from && selection.head < to) || (selection.anchor > from && selection.anchor < to)
  )
}

// A fully replaced block has no DOM caret at either endpoint. When a
// keyboard move or explicit jump lands there, expose the actual text before
// the browser starts editing. Initial previews keep rendering the widget.
export const explicitCursor = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    if (tr.isUserEvent('select.table')) return false
    if (tr.effects.some((effect) => effect.is(showRenderedDiagram))) return false
    if (tr.selection && !tr.docChanged) return tr.selection.main.empty
    return value
  },
})

function editingBlock(state: EditorState, from: number, to: number, table = false) {
  const result = state.field(searchPreview, false)
  if (result && searchPanelOpen(state)) return false
  // Cells have a native editor for the matched text. An opaque widget
  // or a match crossing a column boundary needs the actual Markdown once
  // keyboard focus returns, before a native IME can start composing.
  const selection = state.selection.main
  if (table && result === 'match' && selection.from >= from && selection.to <= to) {
    for (let n: SyntaxNode | null = syntaxTree(state).resolve(selection.from, 1); n; n = n.parent)
      if (n.name === 'TableCell') return n.to < selection.to
  }
  if (touches(state, from, to)) return true
  const { head, anchor, empty } = state.selection.main
  if (!empty) return head === from || head === to || anchor === from || anchor === to
  return (
    (state.field(imeActive, false) || state.field(explicitCursor, false)) &&
    (head === from || head === to)
  )
}

class HeadingNumber extends GutterMarker {
  constructor(readonly elementClass: string) {
    super()
  }
}

const headingLevels = Array.from({ length: 6 }, (_, n) => ({
  row: Decoration.line({ class: 'qy-heading qy-h' + (n + 1) }),
  number: new HeadingNumber('qy-heading-number qy-number-h' + (n + 1)),
}))
const noHeadings = { rows: Decoration.none, numbers: RangeSet.empty as RangeSet<GutterMarker> }

// Source mode changes only line metrics. Let CodeMirror own the text, syntax
// spans and line numbers, including the first visual row of a wrapped title.
function sourceLayout(state: EditorState) {
  if (!state.facet(editorOptions).source) return noHeadings
  const end = metadataEnd(state)
  const rows: Ranges = []
  const numbers: Range<GutterMarker>[] = []
  const { doc } = state
  syntaxTree(state).iterate({
    mode: IterMode.IgnoreMounts,
    enter(ref) {
      const { name, from, to } = ref
      if (
        name === 'Document' ||
        name === 'Blockquote' ||
        name === 'BulletList' ||
        name === 'OrderedList' ||
        name === 'ListItem'
      )
        return
      // Prune whole paragraphs, code fences, comments and embedded grammars.
      if (from < end || !(name.startsWith('ATXHeading') || name.startsWith('SetextHeading')))
        return false
      const setext = name.startsWith('Setext')
      if (!setext && ref.node.firstChild?.to === to) return false
      const style = headingLevels[Number(name.slice(-1)) - 1]
      const first = doc.lineAt(from)
      const last = setext ? doc.lineAt(to).number - 1 : first.number
      // The Setext underline stays visible and editable at body size.
      for (let n = first.number; n <= last; n++) {
        const pos = n === first.number ? first.from : doc.line(n).from
        rows.push(style.row.range(pos))
        numbers.push(style.number.range(pos))
      }
      return false
    },
  })
  return rows.length ? { rows: Decoration.set(rows), numbers: RangeSet.of(numbers) } : noHeadings
}

const sourceHeadings = StateField.define<typeof noHeadings>({
  create: sourceLayout,
  update(value, tr) {
    if (!tr.state.facet(editorOptions).source) return noHeadings
    if (tr.state.field(imeActive, false)) {
      if (!tr.docChanged || value === noHeadings) return value
      return { rows: value.rows.map(tr.changes), numbers: value.numbers.map(tr.changes) }
    }
    if (
      tr.docChanged ||
      tr.reconfigured ||
      tr.startState.field(imeActive, false) ||
      syntaxTree(tr.state) !== syntaxTree(tr.startState)
    )
      return sourceLayout(tr.state)
    return value
  },
  provide: (field) => [
    EditorView.decorations.from(field, (layout) => layout.rows),
    lineNumberMarkers.from(field, (layout) => layout.numbers),
  ],
})

function smallTable(text: string) {
  if (text.length > 100000) return false
  const rows = text.split('\n')
  if (rows.length > 400) return false
  // A sparse row with thousands of pipes must never create a dense DOM.
  return rows.every((row) => (row.split('|').length - 1) * rows.length <= 4096)
}

// For an ordinary manuscript, never walk the entire syntax tree to discover
// that it still has no tables or display math. Test only affected lines,
// including the joined line after a deletion. Positive matches still require
// confirmation by the parser, e.g. a table example inside a code fence.
function needsBlockScan(doc: Text, tr?: Transaction) {
  const known = blockHints.get(doc)
  if (known !== undefined) return known
  const prior = tr && blockHints.get(tr.startState.doc)
  let possible = !!prior
  if (tr?.docChanged && prior === false) {
    tr.changes.iterChangedRanges((_a, _b, from, to) => {
      if (possible) return
      const start = doc.lineAt(from).from,
        end = doc.lineAt(to).to
      possible = blockStart.test(doc.sliceString(start, end))
    })
  } else if (prior === undefined) {
    for (const line of doc.iterLines()) {
      if (blockStart.test(line)) {
        possible = true
        break
      }
    }
  }
  blockHints.set(doc, possible)
  return possible
}

// Multiline replacements must be provided directly to CodeMirror's height
// map. Everything else is derived only for the visible ranges, below.
function buildBlocks(state: EditorState, tr?: Transaction) {
  const options = state.facet(editorOptions)
  if (options.source) return Decoration.none
  const end = metadataEnd(state)
  const ranges: Ranges = []
  function block(from: number, to: number, widget: WidgetType) {
    ranges.push(Decoration.replace({ widget, block: true }).range(from, to))
  }
  if (end) {
    // Leave a real DOM caret below a properties-only file, even without a final LF.
    const last = end === state.doc.length
    const { empty, head } = state.selection.main
    if ((last && empty && head === end) || !editingBlock(state, 0, end))
      ranges.push(
        Decoration.replace({ widget: new MetadataWidget(), block: true, inclusiveEnd: !last }).range(
          0,
          end,
        ),
      )
  }
  if (!needsBlockScan(state.doc, tr)) return Decoration.set(ranges)
  let heights = blockHeights.get(state.doc)
  // A cell edit keeps the table structure intact. Dropping its measured
  // height can evict a focused row below the widget's estimated bottom.
  if (!heights && tr?.docChanged && tr.effects.includes(cellEdit)) {
    const previous = blockHeights.get(tr.startState.doc)
    if (previous) {
      heights = new Map()
      for (const [offset, height] of previous) heights.set(tr.changes.mapPos(offset), height)
      blockHeights.set(state.doc, heights)
    }
  }
  let candidates = 0
  const stack: number[] = []
  syntaxTree(state).iterate({
    mode: IterMode.IncludeAnonymous,
    enter(ref) {
      const { name, from, to, tree, type } = ref
      // The parser reuses balanced subtrees. Skip unchanged runs of plain
      // text, headings and lists, even when their absolute offsets changed.
      if (type.isAnonymous) {
        if (tree && noBlockWidgets.has(tree)) return false
        stack.push(candidates)
        return
      }
      if (name === 'Document') return
      if (name === 'FencedCode') {
        const node = ref.node
        const info = node.getChild('CodeInfo'),
          close = node.lastChild
        if (!info || !isDiagramLanguage(state.sliceDoc(info.from, info.to))) return false
        candidates++
        const header = state.doc.lineAt(from)
        if (
          from < end ||
          editingBlock(state, header.from, to) ||
          close?.name !== 'CodeMark' ||
          close.from === from
        )
          return false
        const last = state.doc.lineAt(close.from)
        const bodyStart = header.to + 1
        const bodyEnd = Math.max(bodyStart, last.from - 1)
        if (bodyEnd - bodyStart > limits.maxSourceLength) return false
        block(
          header.from,
          to,
          new DiagramWidget(
            state.sliceDoc(bodyStart, bodyEnd),
            bodyStart - header.from,
            heights?.get(header.from),
          ),
        )
        return false
      }
      if (name !== 'Table' && name !== 'DisplayMath') return false
      candidates++
      const start = state.doc.lineAt(from).from
      if (from < end || editingBlock(state, start, to, name === 'Table')) return false
      if (
        to - from > 100000 ||
        (name === 'Table' && state.doc.lineAt(to).number - state.doc.lineAt(from).number >= 400)
      )
        return false
      const text = state.sliceDoc(from, to)
      if (name === 'Table') {
        // Keep huge grids in virtualized Markdown instead of allocating
        // thousands of cells as a single DOM node.
        if (smallTable(text)) {
          const context = text.includes('[') ? referenceContext(state) : undefined
          block(
            start,
            to,
            new TableWidget(text, from, state.readOnly, end, context, heights?.get(start)),
          )
        }
      } else if (text.trimEnd().endsWith('$$')) {
        const formula = text.trimEnd().slice(2, -2).trim()
        if (formula) block(start, to, new FormulaWidget(formula, from - start + 2, true))
      }
      return false
    },
    leave({ type, tree }) {
      if (type.isAnonymous && stack.pop() === candidates && tree) noBlockWidgets.add(tree)
    },
  })
  return Decoration.set(ranges, true)
}

function inBlock(state: EditorState) {
  const sel = state.selection.main
  for (const pos of sel.empty ? [sel.head] : [sel.head, sel.anchor]) {
    if (pos <= 65536 && metadataEnd(state) && pos <= metadataEnd(state)) return true
    // A block widget replaces the whole line, including up to three spaces
    // of indentation which Lezer leaves outside the syntax node.
    const row = state.doc.lineAt(pos)
    const first = row.from + (row.text.match(/^ {1,3}/)?.[0].length ?? 0)
    const side = pos <= first ? 1 : -1
    for (
      let n: SyntaxNode | null = syntaxTree(state).resolve(Math.max(pos, first), side);
      n;
      n = n.parent
    ) {
      if (n.name === 'DisplayMath' || n.name === 'Table' || n.name === 'FencedCode') return true
    }
  }
  return false
}

export const blockDecorations = StateField.define<DecorationSet>({
  create: buildBlocks,
  update(value, tr) {
    if (tr.state.facet(editorOptions).source) return Decoration.none
    // A replacement can make the current line part of a preceding table or
    // code fence. Rebuilding that widget during compositionstart changes the
    // browser's text offsets and can leave the first pinyin letter behind.
    // Remove widgets actually consumed by the selection, but keep the rest
    // stable until the IME returns the text node.
    if (tr.state.field(imeActive, false)) {
      if (tr.docChanged && blockHints.has(tr.startState.doc)) needsBlockScan(tr.newDoc, tr)
      if (!tr.docChanged || !value.size) return value
      return value
        .update({
          filter: (from, to, decoration) =>
            !tr.changes.touchesRange(from, decoration.spec.inclusiveEnd === false ? to - 1 : to),
        })
        .map(tr.changes)
    }
    if (
      tr.docChanged ||
      tr.reconfigured ||
      (tr.state.field(searchPreview, false) &&
        searchPanelOpen(tr.state) !== searchPanelOpen(tr.startState)) ||
      tr.state.field(imeActive, false) !== tr.startState.field(imeActive, false) ||
      syntaxTree(tr.state) !== syntaxTree(tr.startState) ||
      (tr.selection && (inBlock(tr.state) || inBlock(tr.startState)))
    )
      return buildBlocks(tr.state, tr)
    return value
  },
  provide: (field) => EditorView.decorations.from(field),
})

function formatInline(view: EditorView) {
  const { state } = view
  const { doc } = state
  const result = state.field(searchPreview, false) && state.selection.main
  const matchedText = (from: number, to: number) => result && result.from >= from && result.to <= to
  const options = state.facet(editorOptions)
  if (options.source && !options.focusMode) return Decoration.none
  const tree = syntaxTree(state)
  const ranges: Ranges = []
  const end = options.source ? 0 : metadataEnd(state)
  const lineClasses = new Map<number, Set<string>>()
  const mark = (from: number, to: number, className: string) => {
    if (from < to) ranges.push(Decoration.mark({ class: className }).range(from, to))
  }
  const hide = (from: number, to: number, active = false, widget?: WidgetType) => {
    if (from < to && (active || doc.lineAt(from).to >= to)) {
      ranges.push((active ? marker : widget ? Decoration.replace({ widget }) : hidden).range(from, to))
    }
  }
  function line(pos: number, cls: string) {
    const start = doc.lineAt(pos).from
    let set = lineClasses.get(start)
    if (!set) lineClasses.set(start, (set = new Set()))
    set.add(cls)
  }
  function linked(from: number, to: number, href: string, direct = false) {
    if (from >= to) return
    const target = href.replace(/^<(.*)>$/, '$1').replace(/^www\./i, 'https://www.')
    const attributes = {
      'data-qy-link': target,
      ...(direct ? { 'data-qy-jump': 'true' } : {}),
      title: direct ? target : t('{key} + 点击打开', { key: hint('Ctrl') }) + ' · ' + target,
    }
    ranges.push(Decoration.mark({ class: 'qy-link', attributes }).range(from, to))
  }
  const focus = doc.lineAt(state.selection.main.head)
  let focusFrom = focus.from,
    focusTo = focus.to
  if (options.focusMode) {
    for (let n: SyntaxNode | null = tree.resolve(state.selection.main.head, 1); n; n = n.parent) {
      if (['FencedCode', 'Table', 'Paragraph', 'Blockquote', 'DisplayMath'].includes(n.name)) {
        focusFrom = n.from
        focusTo = n.to
        break
      }
    }
  }
  for (const { from: low, to: high } of view.visibleRanges) {
    const first = doc.lineAt(low).number,
      last = doc.lineAt(high).number
    const lines = (from: number, to: number, cls: string) => {
      const a = Math.max(first, doc.lineAt(from).number)
      const b = Math.min(last, doc.lineAt(to).number)
      for (let i = a; i <= b; i++) line(doc.line(i).from, cls)
    }
    const numberCode = (start: number, stop: number) => {
      const width = Math.max(2, String(stop - start + 1).length)
      const style = '--qy-code-width:' + width + 'ch'
      const splits = state.field(longLines, false)
      for (let n = Math.max(first, start); n <= Math.min(last, stop); n++) {
        const row = doc.line(n)
        ranges.push(
          Decoration.line({
            attributes: {
              'data-qy-code-line': String(n - start + 1),
              style,
            },
          }).range(row.from),
        )
        if (splits?.size) {
          const part = splits.iter(row.from)
          if (part.value && part.from < row.to) mark(part.from, row.to, 'qy-code-continuation')
        }
      }
    }
    for (let i = first; i <= last; i++) {
      const row = doc.line(i)
      if (options.focusMode && (row.from > focusTo || row.to < focusFrom)) line(row.from, 'qy-dim')
      if (!options.source && row.length === 0 && doc.length) line(row.from, 'qy-blank')
      if (row.from < end) line(row.from, 'qy-raw')
    }
    if (options.source) continue
    tree.iterate({
      from: low,
      to: high,
      enter(ref) {
        const { from, to, name } = ref
        if (name === 'Document') return
        if (from < end || from === to) return false
        const active = touches(state, from, to)
        if (/^(ATX|Setext)Heading/.test(name)) {
          if (name.startsWith('ATX') && ref.node.firstChild?.to === to) return false
          line(from, 'qy-heading qy-h' + name.slice(-1))
          return
        }
        if (name === 'HeaderMark') {
          const row = doc.lineAt(from)
          const limit = to + (/[ \t]/.test(doc.sliceString(to, to + 1)) ? 1 : 0)
          const editing = touches(state, from, limit)
          hide(from, limit, editing)
          if (
            from === row.from &&
            to === row.to &&
            ref.node.parent?.name.startsWith('Setext') &&
            !editing
          ) {
            line(from, 'qy-end')
          }
        } else if (name in inlineTypes) {
          const node = ref.node
          const left = node.firstChild,
            right = node.lastChild
          if (!left || !right || left.to > right.from) return
          const editing = active && !matchedText(left.to, right.from)
          hide(left.from, left.to, editing)
          hide(right.from, right.to, editing)
          mark(left.to, right.from, inlineTypes[name])
          if (name === 'InlineCode') return false
        } else if (name === 'Blockquote') {
          if (to === from + 1) return false
          lines(from, to, 'qy-quote')
        } else if (name === 'QuoteMark') {
          const stop = to + (doc.sliceString(to, to + 1) === ' ' ? 1 : 0)
          hide(from, stop, touches(state, from, stop))
        } else if (name === 'ListMark') {
          if (to === doc.lineAt(from).to) return false
          const task = ref.node.nextSibling
          const isTask = task?.name === 'Task' && doc.lineAt(from).to >= task.from + 3
          const tokenEnd = isTask ? task.from + 3 : to
          const stop = tokenEnd + (/[ \t]/.test(doc.sliceString(tokenEnd, tokenEnd + 1)) ? 1 : 0)
          const editing = touches(state, from, stop)
          if (isTask) {
            const checked = doc.sliceString(task.from + 1, task.from + 2).toLowerCase() === 'x'
            hide(from, stop, editing, new TaskWidget(task.from - from, checked, state.readOnly))
            if (checked) mark(stop, task.to, 'qy-done')
          } else {
            hide(from, stop, editing, new BulletWidget(to - from > 1 ? doc.sliceString(from, to) : ''))
          }
          line(from, 'qy-list')
        } else if (name === 'HorizontalRule') {
          hide(from, to, active, new RuleWidget())
        } else if (name === 'Link' || name === 'Image' || name === 'Autolink') {
          const node = ref.node
          const url = node.getChild('URL')
          const [open, close] = node.getChildren('LinkMark')
          if (!open || !close) return false
          const label = doc.sliceString(open.to, close.from)
          const key = node.getChild('LinkLabel')
          let target = url ? doc.sliceString(url.from, url.to) : ''
          if (!url) {
            const definitions = references(state, end)
            const note =
              name === 'Link' && label.startsWith('^') && definitions.notes.get(label.slice(1))
            if (note) {
              if (from === note.pos) line(from, 'qy-note-line')
              else if (!active) {
                hide(open.from, open.to + 1)
                hide(close.from, close.to)
                const attributes = {
                  'data-qy-note': String(note.pos),
                  title: note.text + ' · ' + t('{key} + 点击查看脚注', { key: hint('Ctrl') }),
                }
                ranges.push(
                  Decoration.mark({ class: 'qy-note', attributes }).range(open.to + 1, close.from),
                )
              }
              return false
            }
            const alias = key ? doc.sliceString(key.from + 1, key.to - 1) : ''
            target = definitions.links.get(labelKey(alias || label)) ?? ''
            if (!target) return
          }
          target = target.replace(/^<(.*)>$/, '$1')
          if (name === 'Image') {
            if (doc.lineAt(from).to < to) return false
            if (!active)
              hide(
                from,
                to,
                false,
                new ImageWidget(target, label, (url?.from ?? open.to) - from, options.resolveImage),
              )
            else mark(from, to, 'qy-marker')
            return false
          }
          const editing = active && !matchedText(open.to, close.from)
          linked(open.to, close.from, target, !editing && target.startsWith('#'))
          hide(open.from, open.to, editing)
          if (doc.lineAt(close.from).to >= to) hide(close.from, to, editing)
          return name === 'Link'
        } else if (name === 'LinkReference' && doc.sliceString(from, from + 2) === '[^') {
          line(from, 'qy-note-line')
          return false
        } else if (name === 'URL') {
          if (!['Link', 'LinkReference'].includes(ref.node.parent?.name ?? ''))
            linked(from, to, doc.sliceString(from, to))
        } else if (name === 'FencedCode' || name === 'CodeBlock') {
          if (name === 'CodeBlock') {
            lines(from, to, 'qy-code')
            numberCode(doc.lineAt(from).number, doc.lineAt(to).number)
            return false
          }
          const node = ref.node,
            info = node.getChild('CodeInfo')
          const header = doc.lineAt(from)
          const closing = node.lastChild
          const closed = closing?.name === 'CodeMark' && closing.from > header.to
          const language = info ? doc.sliceString(info.from, info.to) : ''
          // A lone opening marker has no code to copy or style. In
          // particular, never turn a leftover closing line into a new UI.
          if (!closed && !language && to - header.to <= 512 && !doc.sliceString(header.to, to).trim())
            return false
          lines(from, to, 'qy-code')
          numberCode(header.number + 1, doc.lineAt(to).number - (closed ? 1 : 0))
          line(from, 'qy-code-open')
          const editing = touches(state, from, header.to + 1)
          hide(from, header.to, editing, new CodeHeader(language, to - from, !!closed, state.readOnly))
          if (closed) {
            const reveal = touches(state, closing.from - 1, closing.to)
            line(closing.from, reveal ? 'qy-code-close' : 'qy-code-close qy-end')
            if (!reveal && closing.to === doc.length) line(closing.from, 'qy-code-terminal')
            hide(closing.from, closing.to, reveal)
          }
          return false
        } else if (name === 'InlineMath') {
          if (!active)
            hide(from, to, false, new FormulaWidget(doc.sliceString(from + 1, to - 1), 1, false))
          else mark(from, to, 'qy-raw')
          return false
        } else if (name === 'Table' || name === 'DisplayMath') {
          lines(from, to, 'qy-raw')
          return false
        } else if (name === 'NamedAnchor') {
          if (!active && !matchedText(from, to)) {
            hide(from, to)
            const row = doc.lineAt(from)
            if (row.from === from && row.to === to) line(from, 'qy-blank')
          }
          return false
        } else if (name === 'HTMLTag' || name === 'HTMLBlock') {
          return false
        }
      },
    })
  }
  for (const [from, classes] of lineClasses) {
    ranges.push(Decoration.line({ class: [...classes].join(' ') }).range(from))
    // CodeMirror samples short, unmarked ASCII lines for the default text
    // height. Code and raw Markdown use a smaller font than body text.
    if (classes.has('qy-code') || classes.has('qy-raw')) {
      const row = doc.lineAt(from)
      if (row.length <= 20 && /^[ -~]+$/.test(row.text)) mark(from, row.to, 'qy-verbatim')
    }
  }
  return Decoration.set(ranges, true)
}

const inlineDecorations = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    private pending = false
    constructor(view: EditorView) {
      this.decorations = formatInline(view)
    }
    update(update: ViewUpdate) {
      const { view, startState, state } = update
      // Retain only measured heights, never DOM nodes or table contents.
      // Otherwise scrolling back into a tall table can skip its last rows.
      if (update.heightChanged && !update.transactions.length && state.field(structure, false)) {
        for (const block of view.viewportLineBlocks) {
          if (!(block.widget instanceof TableWidget || block.widget instanceof DiagramWidget)) continue
          let heights = blockHeights.get(state.doc)
          if (!heights) blockHeights.set(state.doc, (heights = new Map()))
          heights.set(block.from, block.height)
        }
      }
      // Preserve the composition node while Windows IMEs own the candidate text.
      if (state.field(imeActive, false)) {
        this.pending = true
        this.decorations = this.decorations.map(update.changes)
      } else if (
        this.pending ||
        update.docChanged ||
        update.viewportChanged ||
        update.selectionSet ||
        (state.field(searchPreview, false) && searchPanelOpen(state) !== searchPanelOpen(startState)) ||
        state.facet(editorOptions) !== startState.facet(editorOptions) ||
        syntaxTree(state) !== syntaxTree(startState)
      ) {
        this.pending = false
        this.decorations = formatInline(view)
      }
    }
  },
  {
    decorations: (plugin) => plugin.decorations,
  },
)

export function renderedImage(view: EditorView, pos: number, direction: -1 | 1) {
  let image: { from: number; to: number } | undefined
  view.plugin(inlineDecorations)?.decorations.between(pos, pos, (from, to, decoration) => {
    if ((direction < 0 ? to : from) === pos && decoration.spec.widget instanceof ImageWidget) {
      image = { from, to }
      return false
    }
  })
  return image
}

function selectedWidget(view: EditorView) {
  const { state } = view
  const { from, to } = state.selection.main
  const blocks = state.field(blockDecorations)
  const inline = view.plugin(inlineDecorations)?.decorations
  let pos: number | undefined
  let table: number | undefined
  const widget = (a: number, b: number, value: Decoration) => {
    if (a <= from && b >= to && value.spec.widget) {
      pos = a
      if (value.spec.widget instanceof TableWidget) table = value.spec.widget.from
      return false
    }
  }
  blocks.between(from, to, widget)
  if (pos === undefined) inline?.between(from, to, widget)
  if (pos === undefined) return
  if (table !== undefined) {
    const root = view.contentDOM.querySelector<HTMLElement>('[data-qy-table="' + table + '"]')
    return root ? highlightTableMatch(root, from, to) : undefined
  }
  const candidates = view.contentDOM.querySelectorAll<HTMLElement>(
    '.qy-diagram,.qy-math,.qy-image,.qy-metadata,.qy-code-header,.qy-task,.qy-rule',
  )
  for (const target of candidates) {
    if (view.posAtDOM(target) !== pos) continue
    target.classList.add('qy-search-widget')
    return { target, edit: undefined, clear: () => target.classList.remove('qy-search-widget') }
  }
}

// A replaced block has just one CodeMirror position on screen. Once the
// viewport has been drawn, navigate inside it without moving keyboard focus.
const searchWidgets = ViewPlugin.fromClass(
  class {
    active?: ReturnType<typeof selectedWidget>
    private events = new AbortController()
    private version = 0
    private reveal = false
    constructor(view: EditorView) {
      // The body has no editable DOM position inside a table. Move a
      // native preedit into the cell before the body IME takes ownership.
      view.dom.addEventListener(
        'compositionstart',
        (event) => {
          if (event.isTrusted && event.target === view.contentDOM && this.active?.edit?.())
            event.stopPropagation()
        },
        { capture: true, signal: this.events.signal },
      )
      this.schedule(view)
    }
    update(update: ViewUpdate) {
      if (!update.state.field(searchPreview) && !update.startState.field(searchPreview)) return
      if (
        update.transactions.some(
          (tr) => tr.isUserEvent('select.search') || tr.isUserEvent('input.replace'),
        )
      )
        this.reveal = true
      if (
        update.docChanged ||
        update.selectionSet ||
        update.viewportChanged ||
        searchPanelOpen(update.state) !== searchPanelOpen(update.startState) ||
        update.state.field(searchPreview) !== update.startState.field(searchPreview) ||
        update.state.facet(editorOptions) !== update.startState.facet(editorOptions) ||
        syntaxTree(update.state) !== syntaxTree(update.startState)
      )
        this.schedule(update.view)
    }
    private schedule(view: EditorView) {
      const token = ++this.version
      this.active?.clear()
      this.active = undefined
      if (view.state.field(searchPreview) !== 'match' || view.state.facet(editorOptions).source) {
        this.reveal = false
        return
      }
      queueMicrotask(() => {
        if (token !== this.version) return
        const match = (this.active = selectedWidget(view))
        if (!match || !this.reveal) return
        view.requestMeasure({
          key: this,
          read: () => match.target,
          write: (target) =>
            queueMicrotask(() => {
              if (this.active !== match || !target.isConnected) return
              this.reveal = false
              target.scrollIntoView({ block: 'center', inline: 'nearest' })
            }),
        })
      })
    }
    destroy() {
      this.version++
      this.events.abort()
      this.active?.clear()
    }
  },
  {
    eventHandlers: {
      beforeinput(event, view) {
        const { state } = view
        if (
          event.target !== view.contentDOM ||
          event.inputType !== 'insertText' ||
          !event.data ||
          !event.cancelable ||
          event.isComposing ||
          view.composing ||
          state.field(imeActive) ||
          state.readOnly ||
          state.facet(editorOptions).source ||
          !state.field(searchPreview)
        )
          return false
        // The browser sees the whole widget as a single uneditable element.
        // Redirect text to the matching cell or exact Markdown range.
        if (this.active?.edit?.(event.data)) return true
        view.dispatch({
          ...state.replaceSelection(event.data),
          userEvent: 'input.type',
          scrollIntoView: true,
        })
        return true
      },
    },
  },
)

export const liveMarkdown = [blockDecorations, sourceHeadings, inlineDecorations, searchWidgets]
