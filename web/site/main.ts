import { copy } from './content'
import { pageTitle, render, packages, routes, svg, type Route } from './render'
import { htmlLang, remember, siteLanguage } from '../lang'
import { downloadPlatform, fetchRelease, type Release } from '../release'
import snapshot from '../snapshot.json'

const site = document.querySelector('#site')!
const page = (location.pathname.replace(/\/$/, '') || '/') as Route
const lang = siteLanguage()
const c = copy[lang]
const doc = document.documentElement
const media = matchMedia('(prefers-color-scheme:dark)')
const theme = () => doc.dataset.theme || (media.matches ? 'dark' : 'light')
const release: Release =
  JSON.parse(document.querySelector('meta[name="folby-release"]')?.getAttribute('content') ?? 'null') ??
  snapshot
if (routes.includes(page) && (lang !== 'en' || !site.querySelector('main'))) {
  const notes = site.querySelector<HTMLTemplateElement>(`#changes template[lang="${htmlLang[lang]}"]`)
  site.innerHTML = render(page, lang, release)
  if (notes) document.getElementById('changes')!.replaceChildren(notes.content)
}
doc.lang = htmlLang[lang]
document.title = pageTitle(page, lang)
document.querySelector<HTMLMetaElement>('meta[name=description]')!.content = c.intro
document.querySelector<HTMLSelectElement>('#language')!.onchange = (e) => {
  remember('lang', (e.target as HTMLSelectElement).value)
  location.reload()
}
const previews = ['editor', 'table', 'preflight', 'bundle']
const previewPath = (name: string) => '/preview-' + lang + '-' + name + '.webp'
let preview = 0
function updateShot() {
  const img = site.querySelector<HTMLImageElement>('[data-shot]')
  if (img) {
    img.src = preview ? previewPath(previews[preview]) : '/editor-' + lang + '-' + theme() + '.webp'
    img.alt = preview ? c.highlights[preview][1] : c.alt
  }
  const themeButton = document.getElementById('theme')!
  themeButton.setAttribute('aria-pressed', String(theme() === 'dark'))
}
updateShot()
media.addEventListener('change', updateShot)
document.getElementById('theme')!.onclick = () => {
  doc.dataset.theme = theme() === 'dark' ? 'light' : 'dark'
  remember('theme', doc.dataset.theme)
  updateShot()
}
const menu = document.getElementById('menu')!
const expand = (value: boolean) => {
  menu.setAttribute('aria-expanded', String(value))
  document.querySelector('.top')!.classList.toggle('open', value)
}
menu.onclick = () => expand(menu.getAttribute('aria-expanded') !== 'true')
document.addEventListener('click', (e) => {
  if (!(e.target as Element).closest('#menu')) expand(false)
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    expand(false)
    menu.focus()
  }
})

if (page === '/') {
  followHeading(document.querySelector<HTMLElement>('.intro h1')!)
  const controls = site.querySelectorAll<HTMLButtonElement>('[data-preview]')
  controls.forEach((button, i) => {
    button.onclick = () => {
      if (i === preview) return
      preview = i
      controls.forEach((node) => node.setAttribute('aria-pressed', String(node === button)))
      document.getElementById('preview-caption')!.textContent = c.highlights[i][1]
      updateShot()
    }
  })
  const zoom = document.querySelector<HTMLDialogElement>('#zoom')!
  const screen = document.querySelector<HTMLButtonElement>('.screen')!
  screen.onclick = () => {
    const shot = screen.querySelector('img')!
    const full = zoom.querySelector('img')!
    full.src = shot.src
    full.alt = shot.alt
    zoom.showModal()
  }
  zoom.onclick = () => zoom.close()
  const tour = site.querySelectorAll<HTMLButtonElement>('[data-step]')
  const example = site.querySelector<HTMLImageElement>('[data-example]')!
  if ('IntersectionObserver' in window) {
    const preload = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          if (!example.hasAttribute('src')) example.src = previewPath('source')
          preload.disconnect()
        }
      },
      { rootMargin: '240px' },
    )
    preload.observe(example)
  } else example.src = previewPath('source')
  tour.forEach(
    (button, i) =>
      (button.onclick = () => {
        tour.forEach((node) => node.setAttribute('aria-pressed', String(node === button)))
        example.src = previewPath(['source', 'diagram', 'focus', 'revisions'][i])
        example.alt = c.steps[i][0]
      }),
  )
  if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const watch = new IntersectionObserver(
      (entries) =>
        entries.forEach(({ target, isIntersecting }) => {
          if (isIntersecting) {
            target.classList.add('arrived')
            watch.unobserve(target)
          }
        }),
      { rootMargin: '0px 0px 30px' },
    )
    site.querySelectorAll('.features,.closing').forEach((section) => watch.observe(section))
  }
}
function followHeading(heading: HTMLElement) {
  const enabled = matchMedia(
    '(any-hover: hover) and (any-pointer: fine) and (prefers-reduced-motion: no-preference) and (forced-colors: none)',
  )
  let frame = 0
  let x = 0,
    y = 0
  const hide = () => {
    cancelAnimationFrame(frame)
    frame = 0
    heading.classList.remove('lit')
  }
  const move = (event: PointerEvent) => {
    if (!enabled.matches || event.pointerType !== 'mouse' || event.buttons) return hide()
    x = event.clientX
    y = event.clientY
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      const bounds = heading.getBoundingClientRect()
      heading.style.setProperty('--pointer-x', x - bounds.left + 'px')
      heading.style.setProperty('--pointer-y', y - bounds.top + 'px')
      heading.classList.add('lit')
    })
  }
  heading.addEventListener('pointerenter', move)
  heading.addEventListener('pointermove', move)
  for (const event of ['pointerdown', 'pointerleave', 'pointercancel'])
    heading.addEventListener(event, hide)
  for (const event of ['blur', 'scroll', 'resize'])
    window.addEventListener(event, hide, { passive: true })
  enabled.addEventListener('change', hide)
}

if (page === '/download') {
  const target = document.getElementById('packages')!
  const status = document.getElementById('network')!
  const os = downloadPlatform(navigator)
  void os.then((platform) => {
    if (platform && release.assets[platform]) target.innerHTML = packages(lang, release, platform)
  })
  status.textContent = c.checking
  Promise.all([fetchRelease(), os])
    .then(([result, platform]) => {
      if (result.tag !== release.tag || JSON.stringify(release.assets) !== JSON.stringify(result.assets))
        target.innerHTML = packages(lang, result, platform)
      status.textContent = ''
    })
    .catch(() => {
      status.textContent = c.fallback
    })
  target.addEventListener('click', async (e) => {
    const button = (e.target as Element).closest<HTMLButtonElement>('[data-copy]')
    if (!button) return
    try {
      await navigator.clipboard.writeText(button.dataset.copy!)
      button.innerHTML = svg('Check', 15)
      setTimeout(() => (button.innerHTML = svg('Copy', 15)), 1800)
    } catch {
      const range = document.createRange()
      range.selectNodeContents(button.previousElementSibling!)
      getSelection()?.removeAllRanges()
      getSelection()?.addRange(range)
    }
  })
}
