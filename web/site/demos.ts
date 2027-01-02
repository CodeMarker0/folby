import { copy } from './content'
import type { Language } from '../lang'

type Clip = {
  image: HTMLImageElement
  control: HTMLButtonElement
  file: string
  visible: boolean
  manual?: boolean
  failed?: boolean
}

export function setupDemos(lang: Language) {
  const c = copy[lang]
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  const { connection } = navigator as Navigator & { connection?: EventTarget & { saveData?: boolean } }
  const autoplay = () => !reduce.matches && !connection?.saveData
  let automatic = autoplay()
  const clips = new Map<Element, Clip>()
  const dialog = document.querySelector<HTMLDialogElement>('#zoom')!
  const full = dialog.querySelector('img')!
  const zoomControl = dialog.querySelector<HTMLButtonElement>('.demo')!
  const poster = (name: string) => '/preview-' + lang + '-' + name + '.webp'
  const gif = (name: string) => '/demo-' + lang + '-' + name + '.gif?v=2'
  let enlarged: Clip | undefined

  // GIFs loop natively. Keep the still in src and release the animation offscreen.
  function display(image: HTMLImageElement, button: HTMLButtonElement, clip: Clip, play: boolean) {
    if (play && image.srcset !== clip.file) image.srcset = clip.file
    if (!play && image.srcset) image.removeAttribute('srcset')
    button.hidden = !!clip.failed
    button.classList.toggle('playing', play)
    button.title = play ? c.stopDemo : c.playDemo
    button.setAttribute('aria-label', button.title)
  }
  function sync(clip: Clip) {
    const animate = !clip.failed && !document.hidden && (clip.manual ?? automatic)
    display(clip.image, clip.control, clip, animate && !enlarged && clip.visible)
    if (enlarged === clip) display(full, zoomControl, clip, animate)
  }
  const refresh = () => clips.forEach(sync)
  function preferenceChanged() {
    if (automatic === autoplay()) return
    automatic = autoplay()
    clips.forEach((clip) => {
      if (clip.manual) clip.manual = undefined
    })
    refresh()
  }
  reduce.addEventListener('change', preferenceChanged)
  connection?.addEventListener?.('change', preferenceChanged)
  document.addEventListener('visibilitychange', refresh)
  const watch =
    'IntersectionObserver' in window
      ? new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              const clip = clips.get(entry.target)!
              if (entry.intersectionRatio >= 0.45) clip.visible = true
              else if (!entry.isIntersecting) clip.visible = false
              sync(clip)
            }
          },
          { threshold: [0, 0.45] },
        )
      : null
  function toggle(clip: Clip, image: HTMLImageElement) {
    clip.manual = !image.srcset
    if (clip.manual && !enlarged && !clip.visible) {
      clip.visible = true
      image.scrollIntoView({ block: 'nearest' })
    }
    sync(clip)
  }
  function fallback(clip: Clip, image: HTMLImageElement) {
    if (!image.srcset) return
    clip.failed = true
    sync(clip)
  }
  function bind(image: HTMLImageElement, name: string) {
    const frame = image.closest('button')!
    const control = document.querySelector<HTMLButtonElement>(`.demo[aria-controls="${frame.id}"]`)!
    const clip: Clip = { image, control, file: gif(name), visible: false }
    clips.set(image, clip)
    control.onclick = () => toggle(clip, image)
    image.onerror = () => fallback(clip, image)
    frame.onclick = () => {
      enlarged = clip
      full.src = image.src
      full.alt = image.alt
      dialog.setAttribute('aria-label', frame.getAttribute('aria-label')!)
      refresh()
      dialog.showModal()
    }
    watch?.observe(image)
    sync(clip)
    return clip
  }
  zoomControl.onclick = () => {
    if (enlarged) toggle(enlarged, full)
  }
  full.onerror = () => {
    if (enlarged) fallback(enlarged, full)
  }
  dialog.onclick = (event) => {
    if (!zoomControl.contains(event.target as Node)) dialog.close()
  }
  dialog.onclose = () => {
    enlarged = undefined
    full.removeAttribute('srcset')
    full.removeAttribute('src')
    refresh()
  }

  for (const image of document.querySelectorAll<HTMLImageElement>('[data-example]')) {
    const name = image.dataset.example!
    image.src = poster(name)
    bind(image, name)
  }
  const hero = bind(document.querySelector<HTMLImageElement>('[data-shot]')!, 'light')
  const tabs = document.querySelectorAll<HTMLButtonElement>('[data-preview]')
  const names = ['editor', 'table', 'preflight', 'bundle']
  let theme = 'light',
    preview = 0
  function update() {
    const name = preview ? names[preview] : theme
    const next = gif(name)
    if (hero.file !== next) {
      hero.image.removeAttribute('srcset')
      hero.manual = undefined
      hero.file = next
      hero.failed = false
    }
    const original = preview ? poster(name) : '/editor-' + lang + '-' + theme + '.webp'
    if (hero.image.getAttribute('src') !== original) hero.image.src = original
    hero.image.alt = preview ? c.highlights[preview][1] : c.alt
    sync(hero)
  }
  tabs.forEach((button, i) => {
    button.onclick = () => {
      if (i === preview) return
      preview = i
      tabs.forEach((node) => node.setAttribute('aria-pressed', String(node === button)))
      document.getElementById('preview-caption')!.textContent = c.highlights[i][1]
      update()
    }
  })
  return (value: string) => {
    theme = value
    update()
  }
}
