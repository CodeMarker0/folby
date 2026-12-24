import katex from 'katex'
import { t } from '../i18n'
// Keep raw assets in Vite's transform graph even when the handbook loads
// this module via SSR and externalizes the KaTeX runtime.
import css from '../../node_modules/katex/dist/katex.min.css?raw'
import license from '../../node_modules/katex/LICENSE?raw'
import fontLicense from './FONT-LICENSE.txt?raw'

// This chunk is loaded only for documents containing math. Replace KaTeX's
// multi-format font sources with embedded WOFF2, never the app's asset paths.
const fonts = import.meta.glob<string>('../../node_modules/katex/dist/fonts/*.woff2', {
  eager: true,
  import: 'default',
  query: '?inline',
})

const embedded = css.replace(/src:url\(fonts\/([-\w]+\.woff2)\)[^;}]+/g, (_, file: string) => {
  const font = fonts['../../node_modules/katex/dist/fonts/' + file]
  if (!font?.startsWith('data:')) throw new Error(t('公式字体加载失败'))
  return `src:url(${font}) format("woff2")`
})

// Keep both licenses with the embedded fonts. A future notice must not be
// able to end the CSS comment or the enclosing HTML style element.
const notices = [license, fontLicense]
  .map((text) => text.replace(/\*\//g, '* /').replace(/<\/style/gi, '<\\/style'))
  .join('\n\n')
export const styles = `/* KaTeX\n${notices}\n*/\n${embedded}`

export function typeset(formula: string, displayMode: boolean) {
  if (formula.length > 32768) throw new Error(t('公式过长'))
  return katex.renderToString(formula, {
    displayMode,
    trust: false,
    strict: 'ignore',
    throwOnError: true,
    maxExpand: 500,
    maxSize: 30,
  })
}
