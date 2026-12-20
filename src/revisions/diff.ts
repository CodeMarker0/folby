// Compare exact source slices including their LF. The editor owns all
// normalization of CRLF and BOM. Applying all changes must reproduce the
// saved version byte-for-byte after the same encoding step.
export interface Change {
  from: number
  to: number
  savedFrom: number
  savedTo: number
  line: number
  savedLine: number
}
export interface Difference {
  changes: Change[]
  grouped: boolean
}
const maxLines = 220000
const maxChanges = 3000
type FileLines = { values: string[]; offsets: number[] }
function index(text: string): FileLines | undefined {
  const offsets = [0],
    values: string[] = []
  for (let start = 0; start < text.length;) {
    if (values.length === maxLines) return
    const lf = text.indexOf('\n', start)
    const end = lf < 0 ? text.length : lf + 1
    values.push(text.slice(start, end))
    offsets.push(end)
    start = end
  }
  return { values, offsets }
}

// Return increasing, non-crossing pairs for lines unique in both windows.
// Identical prose often repeats blank lines and Markdown separators. They
// make poor anchors but can still match in the bounded LCS below.
function anchors(a: string[], b: string[], x: number, X: number, y: number, Y: number) {
  const places = (lines: string[], from: number, to: number) => {
    const counts = new Map<string, number>()
    for (let i = from; i < to; i++) {
      const key = lines[i]
      if (key.trim()) counts.set(key, counts.has(key) ? -1 : i)
    }
    return counts
  }
  const left = places(a, x, X),
    right = places(b, y, Y)
  type Pair = { i: number; j: number; prev?: Pair }
  const ends: Pair[] = []
  for (const [line, i] of left) {
    const j = right.get(line)
    if (i < 0 || j === undefined || j < 0) continue
    let lo = 0,
      hi = ends.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (ends[mid].j < j) lo = mid + 1
      else hi = mid
    }
    ends[lo] = { i, j, prev: ends[lo - 1] }
  }
  const matches: Pair[] = []
  for (let p = ends.at(-1); p; p = p.prev) matches.push(p)
  return matches.reverse()
}

export function diff(current: string, saved: string): Difference {
  if (current === saved) return { changes: [], grouped: false }
  const a = index(current),
    b = index(saved)
  const whole = () => ({
    changes: [
      { from: 0, to: current.length, savedFrom: 0, savedTo: saved.length, line: 1, savedLine: 1 },
    ],
    grouped: true,
  })
  if (!a || !b) return whole()
  const changes: Change[] = []
  let grouped = false
  let remaining = 1_200_000
  const add = (x: number, X: number, y: number, Y: number) => {
    if (x === X && y === Y) return
    const last = changes.at(-1)
    if (last && last.to === a.offsets[x] && last.savedTo === b.offsets[y]) {
      last.to = a.offsets[X]
      last.savedTo = b.offsets[Y]
    } else if (changes.length <= maxChanges)
      changes.push({
        from: a.offsets[x],
        to: a.offsets[X],
        savedFrom: b.offsets[y],
        savedTo: b.offsets[Y],
        line: x + 1,
        savedLine: y + 1,
      })
  }
  const visit = (x: number, X: number, y: number, Y: number, depth: number) => {
    if (changes.length > maxChanges) return
    while (x < X && y < Y && a.values[x] === b.values[y]) {
      x++
      y++
    }
    while (x < X && y < Y && a.values[X - 1] === b.values[Y - 1]) {
      X--
      Y--
    }
    if (x === X || y === Y) {
      add(x, X, y, Y)
      return
    }
    const rows = X - x,
      cols = Y - y
    const work = (rows + 1) * (cols + 1)
    if (work <= Math.min(80000, remaining)) {
      remaining -= work
      const width = cols + 1
      const lengths = new Uint16Array(work)
      for (let i = rows - 1; i >= 0; i--) {
        for (let j = cols - 1; j >= 0; j--) {
          const k = i * width + j
          lengths[k] =
            a.values[x + i] === b.values[y + j]
              ? lengths[k + width + 1] + 1
              : Math.max(lengths[k + width], lengths[k + 1])
        }
      }
      let i = 0,
        j = 0,
        sx = x,
        sy = y
      while (i < rows && j < cols) {
        const k = i * width + j
        if (a.values[x + i] === b.values[y + j]) {
          add(sx, x + i, sy, y + j)
          sx = x + ++i
          sy = y + ++j
        } else if (lengths[k + width] >= lengths[k + 1]) i++
        else j++
      }
      add(sx, X, sy, Y)
      return
    }
    const pairs = depth < 6 ? anchors(a.values, b.values, x, X, y, Y) : []
    if (!pairs.length) {
      grouped = true
      add(x, X, y, Y)
      return
    }
    for (const { i, j } of pairs) {
      visit(x, i, y, j, depth + 1)
      x = i + 1
      y = j + 1
    }
    visit(x, X, y, Y, depth + 1)
  }
  visit(0, a.values.length, 0, b.values.length, 0)
  return changes.length > maxChanges ? whole() : { changes, grouped }
}

export function replacements(current: string, saved: string, changes: Change[]) {
  let last = 0,
    lastSaved = 0
  return changes.map(({ from, to, savedFrom, savedTo }) => {
    if (
      ![from, to, savedFrom, savedTo].every(Number.isSafeInteger) ||
      from < last ||
      from > to ||
      to > current.length ||
      savedFrom < lastSaved ||
      savedFrom > savedTo ||
      savedTo > saved.length
    )
      throw RangeError('Stale document ranges')
    last = to
    lastSaved = savedTo
    return { from, to, insert: saved.slice(savedFrom, savedTo) }
  })
}

// Emphasis is visual only. Compare Unicode code points, never split a UTF-16
// surrogate pair when placing a mark inside a Chinese or emoji-heavy line.
export function emphasize(first: string, second: string) {
  const a = Array.from(first),
    b = Array.from(second)
  let left = 0,
    right = 0
  const n = Math.min(a.length, b.length)
  while (left < n && a[left] === b[left]) left++
  while (right < n - left && a[a.length - right - 1] === b[b.length - right - 1]) right++
  return [
    a.slice(0, left).join(''),
    a.slice(left, a.length - right).join(''),
    a.slice(a.length - right).join(''),
  ]
}
