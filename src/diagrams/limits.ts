export const limits = {
  maxSourceLength: 12000,
  maxNodes: 180,
  maxEdges: 160,
  maxDepth: 12,
  maxOutputLength: 768 * 1024,
  maxLayoutWork: 60000,
}

export type DiagramTheme = 'light' | 'dark'
export type DiagramFailure = 'limit' | 'syntax' | 'unsafe' | 'unsupported' | 'timeout' | 'unavailable'
export class DiagramError extends Error {
  constructor(readonly code: DiagramFailure) {
    super('Mermaid: ' + code)
    this.name = 'DiagramError'
  }
}
export function isDiagramLanguage(info: string) {
  return /^(?:mermaid|mmd)(?:\s|$)/i.test(info.trim())
}

// Treat the document strictly as data. Even in a DOM-free worker there is
// no reason to accept config overrides, embedded resources or interaction.
export function checkSource(source: string) {
  if (source.length > limits.maxSourceLength) throw new DiagramError('limit')
  const lines = source.split(/\r\n?|\n/)
  if (lines.length > 220 || lines.some((line) => line.length > 1024)) throw new DiagramError('limit')
  if (
    /%%\s*\{|(?:^|\n)\s*---(?:\n|\s*$)|(?:^|[;\n])\s*(?:click|href|link)\b|(?:url|image|icon)\s*[:(]|@import|(?:https?|javascript|data|file|blob|vbscript):|<(?:\/?)(?:img|script|svg|iframe|object|embed|style|a|video|audio|link|foreignObject)\b/i.test(
      source,
    )
  )
    throw new DiagramError('unsafe')
  const first = lines.map((line) => line.trim()).find((line) => line && !line.startsWith('%%'))
  if (
    !first ||
    !/^(?:graph|flowchart|sequenceDiagram|classDiagram(?:-v2)?|stateDiagram(?:-v2)?|erDiagram|gantt|pie|journey|timeline|mindmap)(?:[\s;]|$)/i.test(
      first,
    )
  )
    throw new DiagramError('unsupported')
}
