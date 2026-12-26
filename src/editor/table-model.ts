export type Cell = { from: number; to: number; text: string }
export type Model = { rows: Cell[][]; separator: Cell[]; width: number }
export type Axis = 'row' | 'column'

// Keep exact offsets for in-place edits, including empty cells. Parsing by
// split('|') would corrupt escaped pipes, padding, and optional outer bars.
export function parseRow(line: string, offset: number): Cell[] {
  const bounds = [-1]
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') i++
    else if (line[i] === '|') bounds.push(i)
  }
  bounds.push(line.length)
  if (bounds.length > 2 && !line.slice(0, bounds[1]).trim()) bounds.shift()
  if (bounds.length > 2 && !line.slice(bounds.at(-2)! + 1).trim()) bounds.pop()
  return bounds.slice(1).map((right, i) => {
    const left = bounds[i] + 1
    const raw = line.slice(left, right)
    const text = raw.trim()
    const from = offset + left + (text ? raw.indexOf(text) : Math.floor(raw.length / 2))
    return { text, from, to: from + text.length }
  })
}

export function parseTable(source: string): Model {
  let offset = 0
  const rows = source.split('\n').map((line) => {
    const cells = parseRow(line, offset)
    offset += line.length + 1
    return cells
  })
  const [separator] = rows.splice(1, 1)
  const width = rows.reduce((n, cells) => Math.max(n, cells.length), separator.length)
  return { rows, separator, width }
}

export function escapeCell(text: string) {
  let result = '',
    escaped = false
  for (const ch of text.replace(/\r?\n/g, ' ')) {
    if (ch === '|' && !escaped) result += '\\'
    result += ch
    escaped = ch === '\\' && !escaped
  }
  return result
}

export function movedIndex(index: number, from: number, to: number) {
  if (index === from) return to
  if (from < index && index <= to) return index - 1
  if (to <= index && index < from) return index + 1
  return index
}

export function moveTablePart(source: string, axis: Axis, from: number, to: number) {
  const lines = source.split('\n')
  const count = axis === 'column' ? parseRow(lines[0], 0).length : lines.length - 1
  if (
    from === to ||
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    Math.min(from, to) < (axis === 'row' ? 1 : 0) ||
    Math.max(from, to) >= count
  )
    return source
  if (axis === 'row') {
    lines.splice(to + 1, 0, ...lines.splice(from + 1, 1))
    return lines.join('\n')
  }
  return lines
    .map((line) => {
      const cells = parseRow(line, 0)
      const next = cells.map((cell) => cell.text)
      if (Math.min(from, to) >= cells.length) return line
      while (next.length <= Math.max(from, to)) next.push('')
      next.splice(to, 0, ...next.splice(from, 1))
      // Keep the original pipe layout and padding unless a short row needs
      // more cells, or an empty outer cell would turn into a boundary pipe.
      if (next.length === cells.length) {
        let result = '',
          last = 0
        cells.forEach(({ from, to }, index) => {
          result += line.slice(last, from) + next[index]
          last = to
        })
        result += line.slice(last)
        const check = parseRow(result, 0)
        if (
          check.length === next.length &&
          check.every((c, i) => c.text === next[i]) &&
          !/^(?: {4}|\t| {0,3}(?:>|#|[-+*]\s|\d+[.)]\s|~~~|```))/.test(result)
        )
          return result
      }
      return (line.match(/^ {0,3}/)?.[0] ?? '') + '| ' + next.join(' | ') + ' |'
    })
    .join('\n')
}
