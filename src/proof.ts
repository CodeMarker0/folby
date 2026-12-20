// Conservative typography suggestions, always previewed before editing.
// Positions are offsets in the exact source string, so users can undo the
// selected changes together without serializing the Markdown tree.
export interface Suggestion {
  line: number
  from: number
  to: number
  before: string
  insert: string
  left: string
  right: string
  rule: string
  selected: boolean
}

export function proof(text: string, limit = 200) {
  const items: Suggestion[] = []
  let fence = '',
    html = false
  let offset = 0,
    number = 0
  const front =
    /^---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?=\n|$)/.exec(text.slice(0, 65536))?.[0].length ?? 0
  for (const line of text.split('\n')) {
    const start = offset
    offset += line.length + 1
    number++
    if (start < front || line.length > 24000) continue
    const delimiter = line.match(/^(?:(?:> ?)* {0,3})(\x60{3,}|~{3,}|\$\$)(.*)$/)
    if (delimiter) {
      if (!fence && !(delimiter[1] === '$$' && delimiter[2].includes('$$'))) fence = delimiter[1]
      else if (delimiter[1].startsWith(fence) && !delimiter[2].trim()) fence = ''
      continue
    }
    if (fence) continue
    if (line.includes('<!--')) html = true
    if (html) {
      if (line.includes('-->')) html = false
      continue
    }
    // Ignore lines with links, math, escapes, code, HTML and table markup.
    if (/^ {4}|\t|[[\]<>\\|\x60$]|(?:https?:\/\/|www\.)/i.test(line)) continue
    const add = (from: number, to: number, insert: string, rule: string, selected = true) => {
      const prev = items.at(-1)
      if (items.length >= limit || (prev && prev.to > start + from)) return
      items.push({
        line: number,
        from: start + from,
        to: start + to,
        before: line.slice(from, to),
        insert,
        rule,
        selected,
        left: line.slice(Math.max(0, from - 17), from),
        right: line.slice(to, to + 17),
      })
    }
    const punctuation: Record<string, string> = { ',': '，', '!': '！', '?': '？', ':': '：', ';': '；' }
    const rx =
      /(\p{Script=Han})(?:(?=[a-zA-Z0-9])|[,!?:;](?=\p{Script=Han}|$)| {2,}(?=\p{Script=Han})| +(?=[，。！？、；：]))|([a-zA-Z0-9])(?=\p{Script=Han})|([，。；：、])\3+/gu
    for (const match of line.matchAll(rx)) {
      // Consume the prefix instead of a regexp lookbehind so an older
      // WebKit can still parse the startup module. A Han prefix may be
      // a surrogate pair and occupies two UTF-16 code units.
      const prefix = (match[1] || match[2] || '').length
      const s = match[0].slice(prefix),
        pos = match.index! + prefix
      if (!s) add(pos, pos, ' ', '中西文间距')
      else if (punctuation[s]) add(pos, pos + s.length, punctuation[s], '中文标点')
      else if (s[0] === ' ') add(pos, pos + s.length, '', '多余空格')
      else add(pos, pos + s.length, s[0], '连续标点', false)
      if (items.length >= limit) return items
    }
  }
  return items
}
