import { readFileSync, writeFileSync, cpSync, mkdirSync, copyFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve, dirname, relative } from 'node:path'
import { defineConfig, normalizePath, type Connect, type UserConfig } from 'vite'
import { changelog } from './changelog.ts'
import { languages } from './lang.ts'
import sharp from 'sharp'
import { routes, pageTitle, render, type Route } from './site/render.ts'
import { copy } from './site/content.ts'
import { ridges } from './site/ridges.ts'
import { fetchRelease, type Release } from './release.ts'
import snapshot from './snapshot.json' with { type: 'json' }
const root = dirname(fileURLToPath(import.meta.url))
const project = resolve(root, '..')
const outDir = resolve(project, 'dist-web')
const publicDir = resolve(root, '.public')
const origin = 'https://folby.byterunning.cn'
const read = (path: string) => readFileSync(resolve(project, path), 'utf8')

async function prepare() {
  mkdirSync(publicDir, { recursive: true })
  cpSync(resolve(root, 'static'), publicDir, { recursive: true })
  const write = (name: string, content: string) => writeFileSync(resolve(publicDir, name), content)
  copyFileSync(resolve(project, 'public/folby.svg'), resolve(publicDir, 'folby.svg'))
  copyFileSync(resolve(project, 'examples/插图/湖上.webp'), resolve(publicDir, 'lake.webp'))
  write('ridges.svg', ridges())
  write(
    'notices.txt',
    read('THIRD_PARTY_NOTICES.txt') + '\nfflate\n' + read('node_modules/fflate/LICENSE'),
  )
  write(
    'sitemap.xml',
    '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      routes.map((route) => '<url><loc>' + origin + route + '</loc></url>').join('') +
      '</urlset>',
  )
  await Promise.all(
    Object.keys(languages).flatMap((lang) =>
      ['diagram', 'revisions', 'bundle', 'preflight'].map((name) =>
        sharp(
          resolve(
            project,
            'docs/screenshots/windows-' + (lang === 'zh' ? '' : lang + '-') + name + '.png',
          ),
        )
          .webp({ quality: 89 })
          .toFile(resolve(publicDir, 'preview-' + lang + '-' + name + '.webp')),
      ),
    ),
  )
  await sharp(resolve(root, 'static/editor-en-light.webp'))
    .resize(1200, 630, { fit: 'contain', background: '#faf8f4' })
    .png({ palette: true })
    .toFile(resolve(publicDir, 'share.png'))
}
function htmlPage(template: string, route: Route, release: Release) {
  const title = pageTitle(route, 'en')
  const url = origin + route
  const data = JSON.stringify(release)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
  const content = render(route, 'en', release, route === '/changelog' ? changelog(read) : '')
  return template
    .replace(
      '<!--metadata-->',
      () => `<title>${title}</title>
    <meta name="description" content="${copy.en.intro}">
    <meta name="folby-release" content="${data}">
    <link rel="canonical" href="${url}">
    <meta property="og:type" content="website">
    <meta property="og:site_name" content="Folby">
    <meta property="og:title" content="${title}">
    <meta property="og:description" content="${copy.en.intro}">
    <meta property="og:url" content="${url}">
    <meta property="og:image" content="${origin}/share.png">
    <meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
    <meta name="twitter:card" content="summary_large_image">`,
    )
    .replace('<!--content-->', () => content)
}
const cleanUrl: Connect.NextHandleFunction = (req, _res, next) => {
  if (req.url) req.url = req.url.replace(/^\/(play|download|docs|changelog)\/(?=$|\?)/, '/$1')
  next()
}
export default defineConfig(async ({ command, isPreview }): Promise<UserConfig> => {
  let release: Release = snapshot
  if (!isPreview) await prepare()
  if (command === 'build') {
    try {
      release = await fetchRelease(process.env.GITHUB_TOKEN)
    } catch (error) {
      if (process.env.FOLBY_REQUIRE_RELEASE === 'true') throw error
      console.warn('GitHub unavailable. Using checked-in release', snapshot.tag)
    }
    writeFileSync(resolve(publicDir, 'release.json'), JSON.stringify(release))
  }
  const headers = Object.fromEntries(
    read('web/static/_headers')
      .split(/\r?\n\r?\n/)[0]
      .split(/\r?\n/)
      .slice(1)
      .map((line) => {
        const colon = line.indexOf(':')
        return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()]
      }),
  )
  return {
    root,
    publicDir,
    appType: 'mpa',
    cacheDir: resolve(project, 'node_modules/.vite-web'),
    server: {
      host: '127.0.0.1',
      port: 5180,
      strictPort: true,
      fs: { allow: [root, ...['src', 'src-tauri', 'node_modules'].map((dir) => resolve(project, dir))] },
    },
    preview: { host: '127.0.0.1', port: 4180, strictPort: true, headers },
    plugins: [
      {
        name: 'folby-pages',
        enforce: 'pre',
        resolveId(id, importer) {
          if (
            importer &&
            id.endsWith('/host') &&
            resolve(dirname(importer), id) === resolve(project, 'src/host')
          )
            return normalizePath(resolve(root, 'play/host.ts'))
        },
        configureServer(server) {
          server.middlewares.use(cleanUrl)
          server.middlewares.use((req, _, next) => {
            if (['/docs', '/download', '/changelog'].includes(req.url?.split('?')[0] ?? ''))
              req.url = '/index.html'
            next()
          })
        },
        configurePreviewServer(server) {
          server.middlewares.use(cleanUrl)
        },
        transformIndexHtml: {
          order: 'pre',
          handler(html, ctx) {
            if (html.includes('<!--editor-->')) {
              const body = read('index.html').split('<body>')[1].split('<script')[0]
              return html.replace('<!--editor-->', () => body)
            }
            if (command === 'serve' && html.includes('<!--content-->')) {
              const path = (ctx.originalUrl ?? ctx.path).split('?')[0].replace(/\/$/, '')
              return htmlPage(html, routes.find((route) => route === path) ?? '/', release)
            }
            return html
          },
        },
        generateBundle(_, chunks) {
          for (const chunk of Object.values(chunks))
            if (chunk.type === 'chunk') {
              for (const id of Object.keys(chunk.modules)) {
                const file = normalizePath(relative(project, id))
                if (
                  file.startsWith('tests/') ||
                  file === 'src/host.ts' ||
                  file.includes('node_modules/@tauri-apps/')
                )
                  this.error('Desktop or test import in Pages bundle: ' + file)
              }
            }
        },
        writeBundle() {
          if (command !== 'build') return
          const base = readFileSync(resolve(outDir, 'index.html'), 'utf8')
          if (!base.includes('<!--content-->')) throw Error('Missing static site template')
          for (const route of routes)
            writeFileSync(
              resolve(outDir, (route.slice(1) || 'index') + '.html'),
              htmlPage(base, route, release),
            )
        },
      },
    ],
    build: {
      outDir,
      emptyOutDir: true,
      target: 'es2022',
      cssCodeSplit: true,
      reportCompressedSize: false,
      rolldownOptions: {
        input: {
          site: resolve(root, 'index.html'),
          play: resolve(root, 'play.html'),
          missing: resolve(root, '404.html'),
        },
      },
    },
  }
})
