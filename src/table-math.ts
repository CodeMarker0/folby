// Only a complete cell can contain display math. In prose leave double
// dollars untouched, including adjacent formulas and unclosed markers.
export function tableFormula(text: string) {
  if (text.length < 5 || text.length > 32772 || !text.startsWith('$$') || !text.endsWith('$$')) return
  const end = text.length - 2
  for (let i = 2; i < end; i++) {
    if (text[i] === '\\') {
      if (++i === end) return
    } else if (text[i] === '$' || text[i] === '\x60' || text[i] === '\n' || text[i] === '\r') return
  }
  return text.slice(2, end).trim() || undefined
}
