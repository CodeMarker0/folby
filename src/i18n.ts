export const locales = ['zh-CN', 'en', 'ja'] as const
export type Locale = (typeof locales)[number]
export type Language = Locale | 'system'
export type Params = Readonly<Record<string, string | number>>
export type Messages = Readonly<Record<string, readonly [string, string]>>
export const localeNames: Record<Locale, string> = { 'zh-CN': '简体中文', en: 'English', ja: '日本語' }
export const messages: Record<string, readonly [string, string]> = Object.create(null)
for (const bundle of Object.values(
  import.meta.glob<Record<string, Messages>>('./locales/*.ts', { eager: true }),
)) {
  for (const [key, value] of Object.entries(bundle))
    if (key.endsWith('Messages')) Object.assign(messages, value)
}
let current: Locale = 'zh-CN'
export const getLocale = () => current
export function languageFor(tags: readonly string[]): Locale {
  for (const tag of tags) {
    const language = tag.split(/[-_]/)[0].toLowerCase()
    if (language === 'zh') return 'zh-CN'
    if (language === 'en' || language === 'ja') return language
  }
  return 'en'
}
export function setLocale(language: Language) {
  const next =
    language === 'system'
      ? languageFor(
          typeof navigator === 'undefined' ? ['zh'] : (navigator.languages ?? [navigator.language]),
        )
      : language
  if (!locales.includes(next)) return
  current = next
  if (typeof document !== 'undefined') document.documentElement.lang = current
}
export function t(key: string, params?: Params): string {
  const label = current === 'zh-CN' ? key : (messages[key]?.[current === 'en' ? 0 : 1] ?? key)
  if (!params) return label
  // English interface counters are non-negative integers. A count may already
  // be formatted for display. Do a single pass so filenames stay literal.
  if (current === 'en' && label.includes('|')) {
    return label.replace(/\{(\w+)(?:\|([^{}|]+)\|([^{}|]+))?\}/g, (match, name, one, other) => {
      if (!Object.hasOwn(params, name)) return match
      const value = String(params[name])
      if (one === undefined) return value
      return value === '1' ? one : other
    })
  }
  return label.replace(/\{(\w+)\}/g, (match, name) =>
    Object.hasOwn(params, name) ? String(params[name]) : match,
  )
}
