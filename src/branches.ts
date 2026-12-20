import type { Heading } from './document'

type Key = Pick<Heading, 'label' | 'level'>
const same = (a: Key | undefined, b: Key | undefined) =>
  !!a && !!b && a.level === b.level && a.label === b.label
export function hasChildren(rows: Heading[], i: number) {
  return !!rows[i] && !!rows[i + 1] && rows[i + 1].level > rows[i].level
}
export function parentHeading(rows: Heading[], i: number) {
  const row = rows[i]
  if (row) for (let j = i - 1; j >= 0; j--) if (rows[j].level < row.level) return j
  return -1
}
export class Branches {
  // Hold only collapsed heading identifiers. Inactive tabs need neither the
  // complete outline nor an editor snapshot to keep their choices.
  private folded = new Map<number, Key>()
  get size() {
    return this.folded.size
  }
  has(index: number) {
    return this.folded.has(index)
  }
  set(rows: Heading[], i: number, value: boolean) {
    if (value && hasChildren(rows, i)) {
      const { label, level } = rows[i]
      this.folded.set(i, { label, level })
    } else this.folded.delete(i)
  }
  clear() {
    this.folded.clear()
  }
  visible(rows: Heading[], previous?: Heading[]) {
    if (!rows.length || !this.folded.size) return rows
    // Rebase the unchanged tail when headings are inserted or removed above
    // the branch. A renamed or structurally changed branch opens by default.
    let shift = 0,
      tail = Infinity
    if (previous && previous.length && previous.length !== rows.length) {
      let i = previous.length - 1,
        j = rows.length - 1
      while (i >= 0 && j >= 0 && same(previous[i], rows[j])) {
        i--
        j--
      }
      shift = rows.length - previous.length
      tail = i + 1
    }
    const next = new Map<number, Key>()
    for (const [index, key] of this.folded) {
      const i = index >= tail ? index + shift : index
      if (same(rows[i], key) && hasChildren(rows, i)) next.set(i, key)
    }
    this.folded = next
    if (!next.size) return rows
    const result: Heading[] = []
    let level = 7
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]
      if (row.level > level) continue
      result.push(row)
      level = next.has(i) ? row.level : 7
    }
    return result
  }
}
