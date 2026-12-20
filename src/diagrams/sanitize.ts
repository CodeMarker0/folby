import { DiagramError, limits } from './limits'

const ns = 'http://www.w3.org/2000/svg'
const tags = new Set([
  'g',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polygon',
  'polyline',
  'text',
  'tspan',
  'title',
  'desc',
])
const coordinates = new Set([
  'x',
  'y',
  'x1',
  'x2',
  'y1',
  'y2',
  'cx',
  'cy',
  'dx',
  'dy',
  'r',
  'rx',
  'ry',
  'width',
  'height',
  'opacity',
  'stroke-width',
  'stroke-opacity',
  'fill-opacity',
  'stroke-dashoffset',
  'font-size',
  'letter-spacing',
])
const enumerated: Record<string, RegExp> = {
  'text-anchor': /^(start|middle|end)$/,
  'font-weight': /^(bold|normal|[1-9]00)$/,
  'font-style': /^(normal|italic|oblique)$/,
  'stroke-linecap': /^(round|square|butt)$/,
  'stroke-linejoin': /^(miter|round|bevel)$/,
  'fill-rule': /^(nonzero|evenodd)$/,
  'dominant-baseline': /^(middle|central|auto|hanging|alphabetic)$/,
  'text-decoration': /^(underline|none|line-through)$/,
}
const decimal = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d{1,3})?$/i
const color = /^(?:#[a-f0-9]{3,8}|[a-z]{1,24}|(?:rgb|hsl)a?\([\d.%, +/-]{1,72}\))$/i
const font = 'Segoe UI, Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif'

function numeric(value: string) {
  return decimal.test(value) && Math.abs(Number(value)) <= 1e6
}
function allowed(name: string, value: string) {
  if (coordinates.has(name)) return numeric(value)
  if (name === 'stroke' || name === 'fill' || name === 'color') return color.test(value)
  if (name === 'transform')
    return /^(?:(?:matrix|translate|scale|rotate|skewX|skewY)\([eE\d+., \t-]{1,120}\)\s*){1,8}$/.test(
      value,
    )
  if (name === 'd') return value.length <= 65536 && /^[MmLlHhVvCcSsQqTtAaZz0-9eE\s+.,-]+$/.test(value)
  if (name === 'stroke-dasharray' || name === 'points')
    return value.length <= 32768 && /^[eE0-9\s+.,-]+$/.test(value)
  return Object.hasOwn(enumerated, name) && enumerated[name].test(value)
}

function unsafe(): never {
  throw new DiagramError('unsafe')
}

/**
 * Rebuild a detached, static SVG from a positive list of geometry and text
 * attributes. No original nodes, styles, IDs, events, links, foreign HTML,
 * embedded images, fonts or other resource references survive this pass.
 */
export function sanitizeDiagram(input: string): string {
  if (
    input.length > limits.maxOutputLength ||
    new TextEncoder().encode(input).length > limits.maxOutputLength
  )
    throw new DiagramError('limit')
  if (/<!|<\?|<\s*(?:script|image|foreignObject|style|iframe|use|a)\b/i.test(input)) unsafe()
  const tree = new DOMParser().parseFromString(input, 'image/svg+xml')
  const root = tree.documentElement
  if (root.namespaceURI !== ns || root.tagName !== 'svg') unsafe()
  const box = (root.getAttribute('viewBox') || '').trim().split(/[,\s]+/)
  if (box.length !== 4 || !box.every(numeric)) unsafe()
  const [, , w, h] = box.map(Number)
  if (w <= 0 || h <= 0 || w > 16384 || h > 16384 || w * h > 36000000) throw new DiagramError('limit')
  const output = document.implementation.createDocument(ns, 'svg', null)
  const svg = output.documentElement
  let count = 0
  function copy(source: Element, dest: Element, depth: number) {
    if (++count > 3500 || depth > 42) throw new DiagramError('limit')
    for (const attr of Array.from(source.attributes)) {
      const { name, value } = attr
      if (/^on|(?:^|:)href$|^src$/i.test(name)) unsafe()
      if (name === 'style' || name === 'class' || name === 'filter') {
        if (/url\s*\(|@|expression\s*\(|\\|[<>]/i.test(value)) unsafe()
        continue
      }
      if (source === root && (name === 'width' || name === 'height')) continue
      if (name === 'xml:space' && value === 'preserve')
        dest.setAttributeNS('http://www.w3.org/XML/1998/namespace', name, value)
      else if (allowed(name, value)) dest.setAttribute(name, value)
      else if ((name === 'fill' || name === 'stroke' || name === 'color') && !color.test(value)) unsafe()
    }
    for (const child of Array.from(source.childNodes)) {
      if (child.nodeType === 3) {
        if (['title', 'text', 'tspan', 'desc'].includes(source.localName))
          dest.appendChild(output.createTextNode(child.textContent ?? ''))
      } else if (child.nodeType === 1) {
        const original = child as Element
        if (original.namespaceURI !== ns || !tags.has(original.tagName)) unsafe()
        const element = output.createElementNS(ns, original.tagName)
        dest.appendChild(element)
        copy(original, element, depth + 1)
      } else unsafe()
    }
  }
  copy(root, svg, 0)
  svg.setAttribute('viewBox', box.join(' '))
  svg.setAttribute('width', String(w))
  svg.setAttribute('height', String(h))
  svg.setAttribute('font-family', font)
  svg.setAttribute('role', 'img')
  const result = new XMLSerializer().serializeToString(svg)
  if (new TextEncoder().encode(result).length > limits.maxOutputLength) throw new DiagramError('limit')
  return result
}
