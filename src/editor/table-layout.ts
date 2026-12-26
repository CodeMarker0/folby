// Estimate rendered content in em. Never read layout or measure a URL,
// hidden TeX annotation or the dimensions of an asynchronously loaded image.
function contentWidth(node: Node): number {
  if (node instanceof Element) {
    if (node.classList.contains('qy-image')) return 12
    if (node.classList.contains('qy-math')) {
      const visible = node.querySelector('.katex-html')
      return visible ? Math.max(4, contentWidth(visible) + 1) : 6
    }
    let width = 0
    for (const child of node.childNodes) {
      width += contentWidth(child)
      if (width >= 32) break
    }
    return width
  }
  let width = 0
  for (const ch of node.textContent ?? '') {
    width += /[0-9a-z]/.test(ch) ? 0.6 : /[A-Z]/.test(ch) ? 0.76 : /[ -~]/.test(ch) ? 0.45 : 1
    if (width >= 32) break
  }
  return width
}

export function columnLayout(demand: number[]) {
  // A compact column keeps its natural width only alongside substantial prose.
  // The fixed table algorithm divides the remaining space by percentage.
  const mixed = demand.some((size) => size >= 14)
  const weights = demand.map((size) => (mixed && size <= 8 ? 0 : Math.sqrt(size)))
  const sum = weights.reduce((a, b) => a + b, 0)
  const smallest = Math.min(...weights.filter(Boolean))
  const fixed = demand.reduce((total, size, i) => total + (weights[i] ? 0 : size), 0)
  const minWidth = fixed + ((mixed ? 6.5 : 4.75) * sum) / smallest
  const widths = weights.map((weight, i) => (weight ? (weight / sum) * 100 + '%' : demand[i] + 'em'))
  return { minWidth, widths }
}

export function fitColumns(table: HTMLTableElement) {
  const headers = table.rows[0].cells
  if (headers.length < 2) return
  const demand = Array<number>(headers.length).fill(4)
  for (const row of table.rows) {
    for (let c = 0; c < headers.length; c++) {
      if (demand[c] < 34) demand[c] = Math.max(demand[c], Math.min(34, 2 + contentWidth(row.cells[c])))
    }
  }
  const { minWidth, widths } = columnLayout(demand)
  table.style.minWidth = minWidth + 'em'
  for (let i = 0; i < headers.length; i++) headers[i].style.width = widths[i]
}
