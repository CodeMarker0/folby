export const languages = { en: 'English', zh: '简体中文', ja: '日本語' }
export type Language = keyof typeof languages
export const htmlLang = { en: 'en', zh: 'zh-CN', ja: 'ja' } as const
export function localizedFile(name: 'CHANGELOG' | 'PRIVACY', lang: Language) {
  return name + (lang === 'en' ? '' : '.' + htmlLang[lang]) + '.md'
}
export function preferred(tags: readonly string[], explicit?: string | null): Language {
  if (explicit && Object.hasOwn(languages, explicit)) return explicit as Language
  for (const tag of tags) {
    const code = tag.split(/[-_]/)[0].toLowerCase()
    if (Object.hasOwn(languages, code)) return code as Language
  }
  return 'en'
}
export function choice(key: string) {
  try {
    return localStorage.getItem('folby.site.' + key)
  } catch {
    return null
  }
}
export function remember(key: string, value: string) {
  try {
    localStorage.setItem('folby.site.' + key, value)
  } catch {}
}
export function siteLanguage() {
  return preferred(navigator.languages, choice('lang'))
}
