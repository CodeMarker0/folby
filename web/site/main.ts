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
  const translation = site.querySelector<HTMLTemplateElement>(`main template[lang="${htmlLang[lang]}"]`)
  site.innerHTML = render(page, lang, release)
  if (translation) site.querySelector('#changes, #lessons')!.replaceChildren(translation.content)
}
doc.lang = htmlLang[lang]
document.title = pageTitle(page, lang)
document.querySelector<HTMLMetaElement>('meta[name=description]')!.content =
  page === '/markdown' ? c.learnIntro : c.intro
if (page === '/markdown') void import('../learn/main').then(({ enableLessons }) => enableLessons(lang))
document.querySelector<HTMLSelectElement>('#language')!.onchange = (e) => {
  remember('lang', (e.target as HTMLSelectElement).value)
  location.reload()
}
const previews = ['editor', 'table', 'preflight', 'bundle']
const previewPath = (name: string) => '/preview-' + lang + '-' + name + '.webp'
const shot = site.querySelector<HTMLImageElement>('[data-shot]')
const showDemo = shot && demo(shot, 'product-preview')
let preview = 0
function updateShot() {
  if (shot && showDemo) {
    shot.src = preview ? previewPath(previews[preview]) : '/editor-' + lang + '-' + theme() + '.webp'
    shot.alt = preview ? c.highlights[preview][1] : c.alt
    showDemo(preview === 0 ? theme() : previews[preview] === 'table' ? 'table' : undefined)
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
    const full = zoom.querySelector('img')!
    full.src = shot!.src
    full.alt = shot!.alt
    zoom.showModal()
  }
  zoom.onclick = () => zoom.close()
  const tour = site.querySelectorAll<HTMLButtonElement>('[data-step]')
  const example = site.querySelector<HTMLImageElement>('[data-example]')!
  const tourDemo = demo(example, 'tour-preview')
  tourDemo('source')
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
        tourDemo(i === 0 ? 'source' : undefined)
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

// The GIFs play once. Keep src as the high-resolution still for zoom and fallback.
function demo(image: HTMLImageElement, target: string) {
  const control = site.querySelector<HTMLButtonElement>(`.demo[aria-controls="${target}"]`)!
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } }
  let file = ''
  let visible = false
  let played = false
  function label(replay: boolean) {
    control.classList.toggle('replay', replay)
    control.title = replay ? c.replayDemo : c.playDemo
    control.setAttribute('aria-label', control.title)
  }
  function play() {
    if (!file) return
    played = true
    image.srcset = file
    label(true)
  }
  function refresh() {
    if (document.hidden) image.removeAttribute('srcset')
    else if (visible && !played && !reduce.matches && !connection?.saveData) play()
  }
  control.onclick = play
  image.onerror = () => {
    if (!image.srcset) return
    image.removeAttribute('srcset')
    control.hidden = true
  }
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1)!
        visible = entry.intersectionRatio >= 0.45
        if (!entry.isIntersecting) image.removeAttribute('srcset')
        else refresh()
      },
      { threshold: [0, 0.45] },
    ).observe(image)
  }
  reduce.addEventListener('change', () => {
    if (reduce.matches) image.removeAttribute('srcset')
    else refresh()
  })
  document.addEventListener('visibilitychange', refresh)
  return (name?: string) => {
    const next = name ? '/demo-' + lang + '-' + name + '.gif' : ''
    if (file === next) return
    file = next
    played = false
    image.removeAttribute('srcset')
    control.hidden = !file
    label(false)
    refresh()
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
