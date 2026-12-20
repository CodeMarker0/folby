import extensions from '../src-tauri/languages.json'

type Pack = Record<string, string>
type ExtraLocale = keyof typeof extensions
const extra = Object.keys(extensions) as ExtraLocale[]
export const locales = ['zh-CN', 'en', 'ja', ...extra] as const
export type Locale = (typeof locales)[number]
export type Language = Locale | 'system'
export type Params = Readonly<Record<string, string | number>>
export type Messages = Readonly<Record<string, readonly [string, string]>>
export const localeNames = Object.fromEntries([
  ['zh-CN', '简体中文'],
  ['en', 'English'],
  ['ja', '日本語'],
  ...extra.map((tag) => [tag, extensions[tag].name]),
]) as Record<Locale, string>

export const messages: Record<string, readonly [string, string]> = Object.create(null)
for (const bundle of Object.values(
  import.meta.glob<Record<string, Messages>>('./locales/*.ts', { eager: true }),
)) {
  for (const [key, value] of Object.entries(bundle))
    if (key.endsWith('Messages')) Object.assign(messages, value)
}

const packs = import.meta.glob<Pack>('../src-tauri/locales/*.json', { import: 'default' })
let current: Locale = 'zh-CN'
let active: Pack | undefined
let request = 0
let plurals: Intl.PluralRules | undefined
export const getLocale = () => current

export function languageFor(tags: readonly string[]): Locale {
  for (const tag of tags) {
    const [language, ...parts] = tag.toLowerCase().split(/[-_]/)
    if (language === 'zh') {
      if (parts[0] === 'hans') return 'zh-CN'
      if (parts[0] === 'hant' || ['tw', 'hk', 'mo'].includes(parts[0])) return 'zh-TW'
      return 'zh-CN'
    }
    const match = locales.find((code) => code.split('-')[0] === language)
    if (match) return match
  }
  return 'en'
}

export function systemLocale() {
  if (typeof navigator === 'undefined') return 'zh-CN'
  return languageFor(navigator.languages?.length ? navigator.languages : [navigator.language])
}

export async function setLocale(language: Language): Promise<boolean> {
  const next = language === 'system' ? systemLocale() : language
  if (!locales.includes(next)) return false
  const token = ++request
  let pack: Pack | undefined
  if (Object.hasOwn(extensions, next)) {
    const load = packs['../src-tauri/locales/' + next + '.json']
    if (!load) return false
    pack = await load()
    if (request !== token) return false
  }
  active = pack
  current = next
  plurals = undefined
  if (typeof document !== 'undefined') document.documentElement.lang = current
  return true
}

function form(value: string, variants: string) {
  const forms = variants.split('|')
  const number = Number(value.replace(/[.,\s]/g, ''))
  plurals ??= new Intl.PluralRules(current)
  const category = plurals.select(number)
  if (category === 'one') return forms[0]
  if (forms.length === 4) {
    if (category === 'few') return forms[1]
    if (category === 'many') return forms[2]
  }
  return forms[forms.length - 1]
}

export function t(key: string, params?: Params): string {
  const label =
    current === 'zh-CN'
      ? key
      : active && Object.hasOwn(active, key)
        ? active[key]
        : (messages[key]?.[current === 'ja' ? 1 : 0] ?? key)
  if (!params) return label
  // One pass keeps user filenames and Markdown snippets literal.
  return label.replace(/\{(\w+)(?:\|([^{}]+))?\}/g, (match, name, variants) => {
    if (!Object.hasOwn(params, name)) return match
    const value = String(params[name])
    return variants ? form(value, variants) : value
  })
}
