import { htmlLang, siteLanguage } from '../lang'

const lang = siteLanguage()
const message = { en: 'Page not found', zh: '找不到这个页面', ja: 'ページが見つかりません' }[lang]
document.documentElement.lang = htmlLang[lang]
document.querySelector('h1')!.textContent = message
document.title = message + ' · Folby'
