import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Languages,
  Menu,
  Moon,
  Sun,
  Copy,
  FileText,
  Table2,
  ClipboardCheck,
  FolderArchive,
  Play,
  Square,
  RotateCcw,
  Pencil,
  Search,
  Eye,
  Maximize2,
  X,
  type IconNode,
} from 'lucide'
import { languages, htmlLang, localizedFile, type Language } from '../lang.ts'
import { builds, repository, type Platform, type Release } from '../release.ts'
import { copy } from './content.ts'

export const routes = ['/', '/download', '/changelog', '/docs', '/markdown'] as const
export type Route = (typeof routes)[number]
const icons = {
  ArrowDownToLine,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Languages,
  Menu,
  Moon,
  Sun,
  Copy,
  FileText,
  Table2,
  ClipboardCheck,
  FolderArchive,
  Play,
  Square,
  RotateCcw,
  Pencil,
  Search,
  Eye,
  Maximize2,
  X,
}
export function svg(key: keyof typeof icons, size = 18) {
  const glyph: IconNode = icons[key]
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${glyph
    .map(
      ([tag, attrs]) =>
        '<' +
        tag +
        ' ' +
        Object.entries(attrs)
          .map(([k, v]) => k + '="' + v + '"')
          .join(' ') +
        '/>',
    )
    .join('')}</svg>`
}
const github = `<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M12 .8a11.5 11.5 0 0 0-3.63 22.4c.58.1.79-.25.79-.56v-2.13c-3.2.69-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.04-.72.08-.7.08-.7 1.16.08 1.76 1.18 1.76 1.18 1.03 1.76 2.69 1.25 3.35.96.1-.74.4-1.25.73-1.54-2.56-.3-5.25-1.28-5.25-5.69 0-1.26.45-2.29 1.18-3.1-.12-.29-.51-1.46.12-3.05 0 0 .96-.31 3.16 1.18a11 11 0 0 1 5.76 0c2.2-1.49 3.16-1.18 3.16-1.18.63 1.59.24 2.76.12 3.05a4.45 4.45 0 0 1 1.18 3.1c0 4.42-2.7 5.39-5.26 5.67.41.36.78 1.06.78 2.14v3.15c0 .31.2.67.79.56A11.5 11.5 0 0 0 12 .8Z"/></svg>`
const logo = `<a class="wordmark" href="/"><img src="/folby.svg" width="33" height="33" alt="">Folby</a>`
function header(lang: Language, page: Route) {
  const c = copy[lang]
  const items = [
    ['/#features', c.features],
    ['/play', c.play],
    ['/markdown', c.learn],
    ['/download', c.download],
    ['/changelog', c.news],
    ['/docs', c.docs],
  ]
  return `<a class="skip" href="#content">${c.skip}</a><header class="top"><div class="container">
   ${logo}
   <nav id="links">${items.map(([url, title]) => `<a href="${url}" ${page === url ? 'aria-current="page"' : ''}>${title}</a>`).join('')}</nav>
   <div class="controls">
    <a href="${repository}" aria-label="GitHub" title="GitHub">${github}<span>GitHub</span></a>
    <label title="${c.language}">${svg('Languages', 19)}${svg('ChevronDown', 12)}<select id="language" aria-label="${c.language}">${Object.entries(
      languages,
    )
      .map(([k, v]) => `<option value="${k}" ${k === lang ? 'selected' : ''}>${v}</option>`)
      .join('')}</select></label>
    <button id="theme" title="${c.theme}" aria-label="${c.theme}">${svg('Moon', 19)}${svg('Sun', 20)}</button>
    <button id="menu" aria-controls="links" aria-expanded="false" aria-label="${c.menu}">${svg('Menu', 22)}${svg('X', 22)}</button>
   </div></div></header>`
}
function actions(lang: Language) {
  const c = copy[lang]
  return `<div class="buttons"><a href="/play" class="button primary">${c.play} ${svg('ArrowUpRight', 19)}</a><a class="button" href="/download">${svg('ArrowDownToLine', 18)} ${c.cta}</a></div>`
}
function learnLink(lang: Language) {
  const c = copy[lang]
  return `<a class="learn-link" href="/markdown"><span>${c.learnPrompt}</span>
    <span class="learn-sample" aria-hidden="true"><code>**${c.learnExample}**</code> ${svg('ArrowRight', 16)} <strong>${c.learnExample}</strong></span>
    <strong>${c.learn} ${svg('ArrowRight', 17)}</strong></a>`
}
function home(lang: Language, release: Release) {
  const controls = ['FileText', 'Table2', 'ClipboardCheck', 'FolderArchive'] as const
  const c = copy[lang]
  const demo = (target: string, label = '') =>
    `<button type="button" hidden class="demo" aria-controls="${target}" ${label ? `aria-describedby="${label}"` : ''} aria-label="${c.playDemo}">${svg('Play', 15)}${svg('Square', 13)}</button>`
  return `<section class="hero">
    <div class="landscape" aria-hidden="true"></div>
    <img class="bird" aria-hidden="true" src="/flight.svg" width="331" height="226" alt="">
    <div class="intro">
      <a class="badge" href="/changelog"><i></i>Folby ${release.tag.replace(/^v/, '')}<b></b>${c.release} ${svg('ArrowRight', 13)}</a>
      <h1>${c.head}<em>${c.em}</em></h1>
      <p>${c.intro}</p>${actions(lang)}
    </div>
    <div id="features" class="showcase" role="group" aria-label="${c.features}">
      ${c.highlights.map(([label], i) => `<button data-preview="${i}" aria-pressed="${i === 0}" aria-controls="product-preview">${svg(controls[i], 16)}${label}</button>`).join('')}
    </div>
    <div class="caption"><p id="preview-caption" aria-live="polite">${c.highlights[0][1]}</p>${demo('product-preview')}</div>
    <button id="product-preview" class="screen" aria-label="${c.zoom}" aria-haspopup="dialog" aria-describedby="preview-caption">
      <img data-shot="${lang}" width="1800" height="1185" fetchpriority="high" alt="${c.alt}"><span>${svg('Maximize2')}</span>
    </button>
  </section>
  <section class="features container">
    <div class="eyebrow">${c.features}</div>
    <h2>${c.featureTitle}</h2>
    <div class="tour">${Object.entries(c.stories)
      .map(
        ([id, [title, summary]], i) =>
          `<article id="show-${id}">
        <div class="story-heading"><small aria-hidden="true">${String(i + 1).padStart(2, '0')}</small>
          <h3 id="title-${id}">${title}</h3>${demo('preview-' + id, 'title-' + id)}
        </div>
        <p>${summary}</p>
        <button id="preview-${id}" class="feature-view" aria-label="${c.zoom} · ${title}" aria-haspopup="dialog">
          <img data-example="${id}" width="1232" height="812" alt="${title}" loading="lazy">
          <span>${svg('Maximize2')}</span>
        </button>
      </article>`,
      )
      .join('')}</div>
    ${learnLink(lang)}
  </section>
  <section class="closing"><img src="/folby.svg" loading="lazy" width="54" height="54" alt=""><h2>${c.closing}</h2><p>${c.detail}</p>${actions(lang)}</section>
  <dialog id="zoom" aria-label="${c.zoom}"><div class="zoom-tools">${demo('zoom-image')}<button class="close-zoom" aria-label="${c.close}">${svg('X')}</button></div><img id="zoom-image" width="1232" height="812" alt="${c.alt}"></dialog>`
}
export function packages(lang: Language, release: Release, suggest?: Platform) {
  const c = copy[lang]
  const names = {
    windows: 'Windows · ' + c.setup,
    portable: 'Windows · ' + c.portable,
    windowsArm64: 'Windows · ' + c.setup,
    portableArm64: 'Windows · ' + c.portable,
    mac: 'macOS',
    linux: 'Linux',
  }
  const arch = {
    windows: 'x64 · EXE',
    portable: 'x64 · ZIP',
    windowsArm64: 'ARM64 · EXE',
    portableArm64: 'ARM64 · ZIP',
    mac: c.mac + ' · DMG',
    linux: c.linux + ' · amd64 DEB',
  }
  const date = new Intl.DateTimeFormat(htmlLang[lang], { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(release.published),
  )
  return `<div class="release-meta"><a href="${repository}/releases/tag/${release.tag}">${release.tag} ${svg('ArrowUpRight', 14)}</a> · <time datetime="${new Date(release.published).toISOString()}">${date} UTC</time></div>
  ${(Object.keys(builds) as Platform[])
    .filter((key) => release.assets[key])
    .sort((a, b) => Number(b === suggest) - Number(a === suggest))
    .map((key) => {
      const { sha256, url, size } = release.assets[key]!
      const top = key === suggest
      return `<article data-platform="${key}">
      <div><h2>${names[key]} ${top ? '<small>' + c.recommended + '</small>' : ''}</h2>
        <p>${arch[key]} · ${(size / 1048576).toFixed(2)} MiB</p></div>
      <a class="button ${top ? 'primary' : ''}" href="${url}" aria-label="${c.download} ${names[key]} ${arch[key]}">${svg('ArrowDownToLine', 17)} ${c.download}</a>
      <details><summary>SHA-256</summary><code>${sha256}</code><button data-copy="${sha256}" aria-label="${c.copyHash}">${svg('Copy', 15)}</button></details>
    </article>`
    })
    .join('')}
  <p class="fine">${c.sign}</p>
  <div class="related"><a href="${release.checksums}">${c.hashes} ${svg('ArrowUpRight', 14)}</a><a href="${repository}/releases">${c.all} ${svg('ArrowUpRight', 14)}</a></div>`
}
function pageContent(route: Route, lang: Language, release: Release, notes: string) {
  const c = copy[lang]
  if (route === '/') return home(lang, release)
  if (route === '/markdown')
    return `<section class="learn container" id="lessons" lang="${htmlLang[lang]}">${notes}</section>`
  if (route === '/download')
    return `<section class="sub downloads"><h1>${c.packages}</h1><p>${c.pick}</p>
    <p id="network" role="status"></p><div id="packages">${packages(lang, release)}</div></section>`
  if (route === '/changelog')
    return `<section class="sub notes"><h1>${c.news}</h1><p>${c.notes} <a href="${repository}/blob/master/${localizedFile('CHANGELOG', lang)}">${c.more} ↗</a></p>
   <div id="changes" lang="${htmlLang[lang]}">${notes}</div></section>`
  const suffix = lang === 'zh' ? '' : '.' + lang
  const keys = ['Ctrl + /', 'F8', 'F9', 'Ctrl + Shift + G', 'Ctrl + Q', 'Ctrl + S']
  return `<section class="sub guide"><h1>${c.guide}</h1>${learnLink(lang)}<h2>${c.start}</h2><p>${c.guideText}</p><a class="button primary" href="/play">${c.demo} ${svg('ArrowUpRight', 17)}</a>
    <dl>${c.keys.map((key, i) => `<div><dt>${key}</dt><dd><kbd>${keys[i]}</kbd></dd></div>`).join('')}</dl><p>${c.local}</p>
    <a href="${repository}/blob/master/docs/GUIDE${suffix}.md">${c.manual} ↗</a></section>`
}
export function pageTitle(route: Route, lang: Language) {
  const c = copy[lang]
  return route === '/'
    ? c.title
    : { '/download': c.download, '/docs': c.guide, '/changelog': c.news, '/markdown': c.learn }[route] +
        ' · Folby'
}
export function render(route: Route, lang: Language, release: Release, notes = '') {
  const c = copy[lang]
  return (
    header(lang, route) +
    `<main id="content">${pageContent(route, lang, release, notes)}</main><footer class="container">${logo}<span>${c.license}</span><a href="/docs">${c.docs}</a><a href="${repository}/blob/master/${localizedFile('PRIVACY', lang)}">${c.privacy}</a><a href="${repository}">GitHub ↗</a></footer>`
  )
}
