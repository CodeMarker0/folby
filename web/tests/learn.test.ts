// @vitest-environment jsdom
import { test, expect } from 'vitest'
import { examples, groups } from '../learn/examples'
import { labels } from '../learn/labels'
import { hint, preview } from '../learn/preview'
import { lessons } from '../learn/render'
import { htmlLang } from '../lang'

test.each(['en', 'ja', 'zh'] as const)(
  '%s examples pair copyable source with a rendered result',
  (lang) => {
    const tree = document.createElement('div')
    tree.innerHTML = lessons()
    const page =
      lang === 'en'
        ? tree
        : tree.querySelector<HTMLTemplateElement>(`template[lang="${htmlLang[lang]}"]`)!.content
    expect(page.querySelectorAll('article')).toHaveLength(22)
    expect(page.querySelectorAll('[data-filter]')).toHaveLength(labels[lang].categories.length)
    for (const id of Object.values(groups).flat()) {
      const [name, , source] = examples[lang][id]
      const row = page.querySelector('#' + id)!
      expect(row.querySelector('h2')!.textContent).toBe(name)
      expect(row.querySelector('textarea')!.defaultValue).toBe(source)
      expect(row.querySelector('.writing pre')!.textContent).toBe(source)
      expect(row.querySelector('.result')!.children.length).toBeGreaterThan(0)
      expect(hint(source, lang)).toBe('')
    }
    const results = {
      heading: '.sample-h1',
      bold: 'strong',
      italic: 'em',
      strike: 's',
      mark: 'mark',
      underline: 'u',
      rule: 'hr',
      paragraph: 'p+p',
      quote: 'blockquote',
      bullet: 'ul>li',
      order: 'ol>li',
      task: 'input[checked]',
      link: '.sample-link',
      image: 'img[src="/lake.webp"]',
      table: 'table tbody td',
      inline: 'code',
      code: 'pre code',
      math: '.math_inline',
      formula: '.math_block',
      diagram: '.flow',
      note: '.sample-h2',
    }
    for (const [id, selector] of Object.entries(results))
      expect(page.querySelector('#' + id + ' .result ' + selector), id).toBeTruthy()
    expect(page.querySelector('#escape .result')!.textContent).toContain('*')
    expect(page.querySelector('#escape .result')!.textContent).not.toContain('\\')
  },
)
test('beginner hints distinguish missing spaces, full-width symbols and valid markers', () => {
  const c = labels.zh
  for (const text of ['#标题', '###小节', '-相机', '1.出发']) expect(hint(text, 'zh')).toBe(c.gap)
  for (const text of ['＃ 标题', '＊＊词语＊＊', '#　标题']) expect(hint(text, 'zh')).toBe(c.half)
  expect(hint('** 重点 **', 'zh')).toBe(c.tight)
  for (const text of ['## 标题', '*强调*', '---', '- [x] 充电']) expect(hint(text, 'zh')).toBe('')
})
test('practice markup cannot attach pasted scripts, arbitrary images or clickable URLs', () => {
  const out = document.createElement('div')
  out.innerHTML = preview(
    '<script>1</script> ![test](https://example.org/a.png) [url](https://example.org)\n\n- [x] <img src=x>',
    'en',
  )
  expect(out.querySelector('script,img,[href],[onerror]')).toBeNull()
  expect(out.textContent).toContain(labels.en.missing)
  expect(out.querySelector('input')!.getAttribute('data-line')).toBe('2')
})
