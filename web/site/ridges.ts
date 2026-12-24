// Contour lines are drawn once at build time. The centre stays open for the editor.
export function ridges() {
  const paths = (right: boolean) =>
    Array.from({ length: 46 }, (_, n) => {
      const t = n / 45
      const y = right ? 291 : 215
      const h = y + 225 * t
      const a = right ? 78 : 106
      const b = right ? 262 : 201
      return `<path d="M-40 ${h} C76 ${h - 120 + 80 * t},${a + 70 * t} ${h + 150 - 170 * t},${b + 84 * t} ${h + 63 + 14 * t} S430 ${460 - 32 * t},708 481"/>`
    }).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1480 610" preserveAspectRatio="none" fill="none" stroke-width=".9">
 <defs><linearGradient id="line" x2="0" y2="1"><stop stop-color="#ce8366"/><stop offset=".7" stop-color="#df9677"/><stop offset="1" stop-color="#f6c6a1" stop-opacity="0"/></linearGradient></defs>
 <g stroke="url(#line)" opacity=".84"><g>${paths(false)}</g><g transform="translate(1480) scale(-1 1)">${paths(true)}</g></g>
 </svg>`
}
