// Loaded only by scripts/profile-retention.mjs on its loopback Vite server.
import { EditorView } from '@codemirror/view'

const references = { states: [], documents: [], lines: [], outline: [], tabs: [] }
const editor = () => EditorView.findFromDOM(document.querySelector('.cm-editor'))

export function initialize() {
  const view = editor()
  const section =
    '## 云与光\n\n在水上的清晨，**松树**下有一条小路。 A quiet morning on the lake, reflected in the pine trees. 🌿\n\n'
  const text = '# 纸上笔记\n\nLinux smoke test\n' + section.repeat(14000)
  if (!view || view.state.doc.length !== 0 || text.length !== 1274025)
    throw Error('Expected an empty editor and a 14,000-heading fixture')
  view.dispatch({
    changes: { from: 0, insert: text },
    selection: { anchor: text.length },
    scrollIntoView: true,
  })
  view.focus()
  return view.state.doc.length
}

const watch = (name, value) => {
  if (value) references[name].push(new WeakRef(value))
}
export function switchAndEdit(i) {
  const view = editor()
  const tabs = document.querySelectorAll('.tab')
  if (tabs.length !== 2 || !view.hasFocus) throw Error('Unexpected tab or focus state at ' + i)
  watch('states', view.state)
  watch('documents', view.state.doc)
  watch('lines', view.contentDOM.querySelector('.cm-line'))
  watch('outline', document.querySelector('.outline-item'))
  if (i < 2) watch('tabs', document.querySelector('.tab.current'))
  if (i % 2 === 0) {
    view.contentDOM.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', ctrlKey: true, bubbles: true }),
    )
  }
  tabs[i % 2].click()
  if (!tabs[i % 2].classList.contains('current')) throw Error('Tab was not activated')
  const length = view.state.doc.length
  if (length >= 1274025 !== (i % 2 === 1)) throw Error('Wrong active manuscript at ' + i)
  const insert = '\n\n第 ' + (i + 1) + ' 次问候：你好！'
  view.dispatch({
    changes: { from: length, insert },
    selection: { anchor: length + insert.length },
    userEvent: 'input.type',
    scrollIntoView: true,
  })
  if (view.state.doc.sliceString(length) !== insert) throw Error('Edited text mismatch')
  if (view.dom.classList.contains('qy-source') !== i % 4 < 2) throw Error('Wrong mode')
}

export function observe() {
  const counts = {}
  for (const [key, list] of Object.entries(references)) {
    counts[key] = { seen: list.length, alive: list.reduce((a, ref) => a + (ref.deref() ? 1 : 0), 0) }
  }
  return counts
}
