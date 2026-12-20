import type { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { t } from './i18n'

// CodeMirror descriptions contain human names, file extensions and aliases.
// A fenced info string requires a single token. Each token we offer must
// resolve to exactly the same grammar when a saved file is reopened.
interface Entry {
  id: string
  name: string
  aliases: string[]
  grammar?: LanguageDescription
}
const common = [
  '',
  'javascript',
  'typescript',
  'python',
  'rust',
  'bash',
  'json',
  'html',
  'css',
  'sql',
  'java',
  'cpp',
  'csharp',
  'go',
  'markdown',
  'mermaid',
  'yaml',
]
const labels = new Map<string, string[]>([
  ['C++', ['cpp']],
  ['C#', ['csharp']],
  ['F#', ['fsharp']],
  ['MS SQL', ['mssql', 'tsql']],
  ['MariaDB SQL', ['mariadb']],
  ['PostgreSQL', ['postgresql', 'postgres', 'pgsql']],
  ['Closure Stylesheets (GSS)', ['gss']],
  ['Properties files', ['ini', 'properties']],
  ['Angular Template', ['angular']],
  ['Xù', ['xu']],
  ['JavaScript', ['javascript', 'nodejs']],
  ['Python', ['python', 'python3', 'py3']],
  ['Shell', ['bash', 'shellscript']],
  ['Dockerfile', ['dockerfile', 'docker']],
  ['PowerShell', ['powershell', 'pwsh']],
  ['Objective-C', ['objective-c', 'objectivec']],
])

function catalog() {
  const items: Entry[] = [
    { id: '', name: '', aliases: ['text', 'txt', 'plaintext', 'plain', 'none'] },
    { id: 'mermaid', name: 'Mermaid', aliases: ['mmd'] },
  ]
  const byKey = new Map<string, Entry>()
  const extensions = new Map<string, Entry | null>()
  for (const grammar of languages) {
    const { name } = grammar
    const preferred = labels.get(name) ?? []
    const id = preferred[0] ?? name.toLowerCase().replace(/\s+/g, '-')
    const aliases = [...new Set([...preferred, ...grammar.alias])]
    const item = { id, name, aliases, grammar }
    items.push(item)
    for (const ext of grammar.extensions) {
      const key = ext.toLowerCase()
      if (!/^[a-z][\w+.-]*$/.test(key)) continue
      const other = extensions.get(key)
      extensions.set(key, other === undefined || other === item ? item : null)
    }
  }
  for (const item of items) byKey.set(item.id, item)
  for (const item of items) {
    for (const key of item.aliases) if (!byKey.has(key)) byKey.set(key, item)
  }
  // Only use unambiguous extensions. In particular "m" could mean
  // Objective-C, Octave or Mathematica, and "text" is never LaTeX.
  for (const [key, item] of extensions) {
    if (!item || byKey.has(key)) continue
    item.aliases.push(key)
    byKey.set(key, item)
  }
  const priority = (id: string) => {
    const index = common.indexOf(id)
    return index === -1 ? common.length : index
  }
  items.sort((a, b) => priority(a.id) - priority(b.id) || a.name.localeCompare(b.name, 'en'))
  return { items, byKey }
}

let data: ReturnType<typeof catalog> | undefined
const getCatalog = () => (data ??= catalog())

export function codeLanguage(name: string) {
  return getCatalog().byKey.get(name.toLowerCase())
}

export function codeGrammar(name: string) {
  return codeLanguage(name)?.grammar ?? null
}

export function languageLabel(name: string) {
  const entry = codeLanguage(name)
  return !entry ? name : entry.name || t('纯文本')
}

export interface CodeChoice {
  id: string
  name: string
  custom?: boolean
}

export const languageToken = /^[\w.+#-]{1,32}$/

export function languageChoices(input: string, custom = false): CodeChoice[] {
  const typed = input.trim()
  const query = typed.toLowerCase()
  const matches: CodeChoice[][] = [[], [], [], []]
  for (const item of getCatalog().items) {
    const name = item.name || t('纯文本')
    const label = name.toLowerCase()
    const rank =
      !query || item.id === query || label === query || item.aliases.includes(query)
        ? 0
        : label.startsWith(query) || item.id.startsWith(query)
          ? 1
          : item.aliases.some((a) => a.startsWith(query))
            ? 2
            : label.includes(query)
              ? 3
              : -1
    if (rank >= 0) matches[rank].push({ id: item.id, name })
  }
  const options = matches.flat()
  if (custom && languageToken.test(typed) && !matches[0].length)
    options.push({ id: typed, name: t('使用“{name}”', { name: typed }), custom: true })
  return options
}
