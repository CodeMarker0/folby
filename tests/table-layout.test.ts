// @vitest-environment jsdom
import { expect, test } from 'vitest'
import { columnLayout, fitColumns } from '../src/editor/table-layout'

test('similar columns divide the available space evenly', () => {
  expect(columnLayout([4, 4, 4, 4]).widths).toEqual(['25%', '25%', '25%', '25%'])
  expect(columnLayout([34, 34]).widths).toEqual(['50%', '50%'])
})

test('compact columns shrink without starving longer fields as the paper changes width', () => {
  const layout = columnLayout([4, 18, 7, 32])
  expect(layout.widths[0]).toBe('4em')
  expect(layout.widths[2]).toBe('7em')
  const shares = [parseFloat(layout.widths[1]), parseFloat(layout.widths[3])]
  expect(shares[0] + shares[1]).toBeCloseTo(100)
  expect(shares[0]).toBeLessThan(shares[1])
  expect(((layout.minWidth - 11) * shares[0]) / 100).toBeCloseTo(6.5)
})

test('one huge link, an image or hidden TeX cannot dominate the grid', () => {
  const table = document.createElement('table')
  const head = table.insertRow(),
    body = table.insertRow()
  for (const title of ['ID', 'Title', 'Value', 'Photo', 'Notes']) {
    const th = document.createElement('th')
    th.textContent = title
    head.append(th)
    body.insertCell()
  }
  body.cells[0].textContent = '01'
  body.cells[1].innerHTML = '<a href="https://example.org/' + 'a'.repeat(5000) + '">湖上</a>'
  body.cells[2].innerHTML =
    '<span class="qy-math"><span hidden>' +
    'x'.repeat(5000) +
    '</span><span class="katex-html">x</span></span>'
  body.cells[3].innerHTML = '<span class="qy-image"><img alt="' + 'z'.repeat(1000) + '"></span>'
  body.cells[4].textContent = '文'.repeat(30000)
  fitColumns(table)
  const styles = () => [...head.cells].map((c) => c.style.width)
  const first = styles()
  expect(first.slice(0, 3).every((w) => w.endsWith('em'))).toBe(true)
  expect(parseFloat(first[3])).toBeGreaterThan(30)
  body.cells[3].firstElementChild!.textContent = '图片未载入'
  body.cells[4].textContent = '文'.repeat(100)
  fitColumns(table)
  expect(styles()).toEqual(first)
})
