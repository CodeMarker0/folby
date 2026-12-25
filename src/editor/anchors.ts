import { GFM, parser } from '@lezer/markdown'
import { extras, namedAnchor } from '../markdown-syntax'

const markdown = parser.configure([GFM, extras])

// Large manuscripts only parse the visible window in the editor. Use the
// document grammar for off-screen targets, without matching code examples.
export function indexAnchors(text: string, start: number) {
  const result = new Map<string, number>()
  markdown.parse(text.slice(start)).iterate({
    enter({ name, from, to }) {
      if (name !== 'NamedAnchor') return
      const id = namedAnchor(text.slice(start + from, start + to))?.[2]
        .normalize('NFC')
        .toLowerCase()
      if (!id || result.has(id)) return
      const suffix = text.slice(start + to, start + to + 128)
      const next = /^[ \t]*\n(?:[ \t]*\n)*[ \t]*(?=#{1,6}[ \t])/.exec(suffix)
      result.set(id, start + (next ? to + next[0].length : from))
    },
  })
  return result
}
