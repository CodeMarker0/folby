#!/usr/bin/env node
// Run with Node 22+ after npm ci. "node scripts/notices.mjs --check"
// verifies the release notices, "--fonts-only" limits work to KaTeX data.
// --metadata <file> accepts a precomputed, locked, four-target cargo graph.
// --refresh re-downloads upstream records and re-reads the Windows GNU
// standard library report. --rust-doc-dir points to the toolchain's share/doc.
// --loader <path> verifies the exact DLL included in an extracted release.
// External source text is pinned by normalized SHA-256. A previous output
// serves as a content-addressed cache for offline reproduction.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { inflateRawSync } from 'node:zlib'
import { strict as assert } from 'node:assert'

const root = fileURLToPath(new URL('..', import.meta.url))
process.chdir(root)
const cli = process.argv.slice(2)
const arg = flag => cli.includes(flag) ? cli[cli.indexOf(flag) + 1] : undefined
const verify = cli.includes('--check')
const noticeFile = 'THIRD_PARTY_NOTICES.txt'
const fontFile = 'src/publish/FONT-LICENSE.txt'
const clean = str => str.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim()
const read = file => clean(fs.readFileSync(file, 'utf8'))
const json = file => JSON.parse(read(file))
const hash = data => createHash('sha256').update(data).digest('hex')
const output = (file, text) => {
  assert(!text.includes('\uFFFD'), 'Invalid text encoding in ' + file)
  if (verify) assert(fs.existsSync(file) && read(file) === text, 'Stale or missing ' + file)
  else fs.writeFileSync(file, text + '\n', 'utf8')
  console.log((verify ? 'Checked ' : 'Wrote ') + file + ' (' + Buffer.byteLength(text + '\n') + ' B)')
}

async function download(url) {
  assert(url.startsWith('https://'))
  for (let i = 0; ; i++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(45000) })
      if (!response.ok) throw Error('HTTP ' + response.status)
      return Buffer.from(await response.arrayBuffer())
    } catch (err) {
      if (i === 2) throw Error('Download failed for ' + url, { cause: err })
      await new Promise(resolve => setTimeout(resolve, (i + 1) * 750))
    }
  }
}

async function buildFonts() {
  const dir = 'node_modules/katex/dist/fonts'
  const source = 'https://openfontlicense.org/documents/OFL.txt'
  const heading = '-'.repeat(59) + '\nSIL OPEN FONT LICENSE Version 1.1'
  const existing = fs.existsSync(fontFile) ? read(fontFile) : ''
  let fullText = existing.slice(existing.indexOf(heading))
  if (hash(fullText) !== '6f9807a7127177a76fae2209e11f4b90d01a50cbfdb3dfe5704c2dcb2c68a3d1') {
    const template = clean((await download(source)).toString())
    assert.equal(hash(template), '45b7a65081eff71aee0dda7ac45f5c6f220a3faa5d2bc5e171a8a2e8f19c915c', 'Inspect changed OFL template')
    fullText = template.slice(template.indexOf(heading))
    assert(fullText.startsWith(heading))
  }
  const notices = new Set()
  const names = fs.readdirSync(dir).filter(name => name.endsWith('.ttf')).sort()
  assert(names.length > 0)
  for (const file of names) {
    const info = fontInfo(path.join(dir, file))
    assert(info[13].includes('SIL Open Font License, Version 1.1'))
    assert(info[13].includes('Reserved Font Name ' + info[1] + '.'))
    for (const extension of ['.woff', '.woff2']) assert(fs.existsSync(path.join(dir, file.replace('.ttf', extension))))
    notices.add(clean(info[13]))
  }
  const version = json('node_modules/katex/package.json').version
  const text = [
    'KaTeX mathematical fonts  ·  SIL Open Font License 1.1',
    'Package https://www.npmjs.com/package/katex/v/' + version,
    'Notice source  ·  OpenType name record 13, katex/dist/fonts/*.ttf',
    'License source  ·  ' + source,
    '',
    ...names.map(name => name.slice(0, -4)),
    '',
    ...[...notices].map(item => item + '\n'),
    fullText,
  ].join('\n')
  return text
}


// Extract the English Windows name records from packaged TrueType files.
function fontInfo(file) {
  const bytes=fs.readFileSync(file), read16=i=>bytes.readUInt16BE(i), read32=i=>bytes.readUInt32BE(i)
  for(let i=0; i<read16(4);i++){
    const row=12+i*16
    if(bytes.toString('ascii',row,row+4)!=='name')continue
    const start=read32(row+8), offset=start+read16(start+4)
    const result={}
    for(let j=0;j<read16(start+2);j++){
      const name=start+6+j*12
      if(read16(name)!==3) continue
      const from=offset+read16(name+10)
      result[read16(name+6)]=Buffer.from(bytes.subarray(from,from+read16(name+8))).swap16().toString('utf16le')
    }
    return result
  }
  throw Error(file)
}

const fonts = await buildFonts()
output(fontFile, fonts)
// Release components and content-addressed license records.

const old = fs.existsSync(noticeFile) ? read(noticeFile) : ''
const cache = new Map()
const texts = new Map()
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0
for (const item of old.matchAll(/^===== BEGIN TEXT ([0-9a-f]{64}) =====\n([\s\S]*?)\n===== END TEXT =====$/gm)) {
  if (hash(item[2]) === item[1]) cache.set(item[1], item[2])
}
function reference(text, name) {
  text = clean(text)
  assert(text.length && !text.includes('\u0000'), 'Missing or invalid text for ' + name)
  const digest = hash(text)
  const key = digest.slice(0, 14)
  assert(!texts.has(key) || texts.get(key) === text, 'Ambiguous short ID')
  texts.set(key, text)
  return '[' + key + '] ' + name
}
const pinnedText = async (url, digest) => {
  const text = !cli.includes('--refresh') && cache.has(digest)
    ? cache.get(digest) : clean((await download(url)).toString('utf8'))
  assert.equal(hash(text), digest, 'Unexpected source change at ' + url)
  return reference(text, url)
}
const github = (relative, digest) => pinnedText('https://raw.githubusercontent.com/' + relative, digest)

const platforms = [
  'x86_64-pc-windows-gnu', 'x86_64-unknown-linux-gnu', 'aarch64-apple-darwin', 'x86_64-apple-darwin',
]
const home = process.env.USERPROFILE ?? process.env.HOME
function cargoMetadata() {
  const precomputed = arg('--metadata')
  if (precomputed) return json(precomputed)
  const exe = process.platform === 'win32' ? 'cargo.exe' : 'cargo'
  const candidate = path.join(process.env.CARGO_HOME || path.join(home, '.cargo'), 'bin', exe)
  return JSON.parse(execFileSync(process.env.CARGO || (fs.existsSync(candidate) ? candidate : exe), [
    'metadata', '--format-version=1', '--locked', '--manifest-path', 'src-tauri/Cargo.toml',
    ...platforms.map(triple => '--filter-platform=' + triple),
  ], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true }))
}

const licenseName = /^(?:licen[sc]e|copying|copyright|notice|third[-_. ]party[-_. ](?:licen[sc]e|notices?)|unlicen[sc]e|credits|exceptions|[A-Z]+[-_.]LICEN[SC]E)/i
function localNotices(dir, extra = []) {
  const files = fs.readdirSync(dir, { withFileTypes: true })
    .filter(file => file.isFile() && licenseName.test(file.name)).map(file => file.name)
  return [...new Set([...files, ...extra])].sort().map(name => reference(read(path.join(dir, name)), name))
}

// Some package-level licenses have no identification line. Include the
// attribution paragraphs from source headers as well as the actual notices.
function sourceCredits(dir) {
  const rootFiles = fs.readdirSync(dir, { withFileTypes: true }).filter(file => file.isFile()).map(file => file.name)
  const src = path.join(dir, 'src')
  const subFiles = fs.existsSync(src) ? fs.readdirSync(src, { recursive: true }).map(file => path.join('src', file)) : []
  const notices = new Set()
  const buffer = Buffer.alloc(8192)
  for (const file of [...rootFiles, ...subFiles]) {
    if (!/\.(?:rs|m?js|ts|cc|c|h)$/.test(file)) continue
    const fd = fs.openSync(path.join(dir, file), 'r')
    let size
    try { size = fs.readSync(fd, buffer) } finally { fs.closeSync(fd) }
    const lines = buffer.toString('utf8', 0, size).split(/\r?\n/).slice(0, 50)
    for (let i = 0; i < lines.length; i++) {
      if (!/^\s*(?:\/\/[\/!]?|\/\*+|\*)\s*Copyright\s+(?:\(c\)\s+|©\s+)?(?:19|20)\d\d\b/i.test(lines[i])) continue
      const paragraph = []
      for (; i < lines.length; i++) {
        if (paragraph.length && /^\s*\/(?:\*|\/[!\/])/.test(lines[i])) break
        const match = /^\s*(?:\/\/[\/!]?|\/\*+|\*)\s*(.+?)\s*$/.exec(lines[i])
        if (!match || match[1] === '/') break
        paragraph.push(match[1].replace(/\*\/$/, '').trim())
        if (lines[i].includes('*/')) break
      }
      const text = paragraph.join(' ')
      assert(text && !text.includes('\uFFFD'))
      notices.add(text)
    }
  }
  return [...notices].sort()
}

function webComponents() {
  const pkg = json('package.json')
  const lock = json('package-lock.json')
  const included = new Map()
  const emittedHelpers = ['vite', 'rolldown', '@rolldown/pluginutils']
  const entries = []
  for (const [dir, row] of Object.entries(lock.packages)) {
    if (!dir) continue
    const name = dir.split('node_modules/').at(-1)
    if (row.dev && !emittedHelpers.includes(name)) continue
    const manifest = json(path.join(dir, 'package.json'))
    assert.equal(manifest.name, name)
    assert.equal(manifest.version, row.version, 'Run npm ci to install the locked version of ' + name)
    assert(row.license && row.integrity, 'Missing npm license or integrity metadata for ' + dir)
    const files = localNotices(dir, name === 'dompurify' ? ['src/license_header'] : [])
    assert(files.length, 'No license found for ' + dir)
    if (name === 'mermaid' || name === '@mermaid-js/core') {
      assert(files.some(record => record.endsWith(' THIRD_PARTY_NOTICES')), 'Missing upstream notices for ' + dir)
    }
    const label = name + '@' + row.version
    if (included.has(label)) {
      assert.equal(row.integrity, included.get(label))
      continue
    }
    included.set(label, row.integrity)
    const role = row.dev ? 'build helpers' : Object.hasOwn(pkg.dependencies, name) ? 'direct' : 'transitive'
    const lines = [
      label + '   |   ' + role + '   |   ' + row.license,
      'https://www.npmjs.com/package/' + name + '/v/' + row.version,
    ]
    if (name === 'lucide') lines.push('The icon license also includes the Feather-derived icons and their MIT notice.')
    if (name === 'katex') lines.push('Mathematical fonts have separate declarations in section 3.')
    if (name === 'mermaid') {
      lines.push('The editor uses a local worker with selected Mermaid plug-ins. This inventory',
        'includes upstream notices for the complete npm dependency family, including',
        'additional diagram types distributed by the package.')
    }
    if (name === 'dompurify') lines.push('Source distribution https://registry.npmjs.org/dompurify/-/dompurify-' + row.version + '.tgz')
    entries.push([...lines, ...sourceCredits(dir), ...files].join('\n'))
  }
  for (const name of [...Object.keys(pkg.dependencies), ...emittedHelpers]) {
    assert([...included.keys()].some(k => k.startsWith(name + '@')), 'Missing package ' + name)
  }
  return { entries: entries.sort(), helperCount: emittedHelpers.length }
}

const supplemental = {
  'libdbus-sys': ['vendor/dbus/COPYING', 'vendor/dbus/cmake/modules/COPYING-CMAKE-SCRIPTS'],
  'regex-syntax': ['src/unicode_tables/LICENSE-UNICODE'],
  'tracing-core': ['src/spin/LICENSE'],
  'wayland-protocols': ['protocols/COPYING'],
}

// These crates omit their license files from the .crate archive. Prefer
// the exact repository commit from Cargo's .cargo_vcs_info.json. The old
// winapi architecture package predates that metadata and uses its parent
// winapi 0.3.9 revision, whose x86_64/Cargo.toml declares version 0.4.0.
async function upstreamLicense(pkg, dir, std) {
  if (pkg.name === 'selectors') return [
    'No stand-alone license file in the archive. MPL text provided by Mozilla.',
    await pinnedText('https://www.mozilla.org/media/MPL/2.0/index.txt', '86cf9656479f1edb82245b985f4a2cc0d503b945766ebeda4269c60b307699ae'),
  ]
  if (pkg.name === 'winapi-x86_64-pc-windows-gnu') {
    assert.equal(pkg.version, '0.4.0')
    const repo = 'retep998/winapi-rs/796a8e6c2971dc2ff1bcff166e6671284f9b5b6b/x86_64/'
    return [
      await github(repo + 'LICENSE-APACHE', '6dc0e068dcf3a5bc8e054205b85b7720e1d49265bbc64bf515d2cf79197df69a'),
      await github(repo + 'LICENSE-MIT', '2d01145596179ab6c55eade02ee8ad2c2172de88f2232625a00f17bb254b8c3a'),
    ]
  }
  const commit = json(path.join(dir, '.cargo_vcs_info.json')).git.sha1
  assert(/^[a-f0-9]{40}$/.test(commit))
  const license = (repo, file, digest) => github(repo + '/' + commit + '/' + file, digest)
  if (pkg.name === 'tauri-plugin') return [
    await license('tauri-apps/tauri', 'LICENSE-MIT', '89ff9689dcf9dd53968785d05a26f7898bb169dbfcada8d032b3e68cf0d55607'),
  ]
  if (pkg.name === 'alloc-stdlib') return [
    await license('dropbox/rust-alloc-no-stdlib', 'LICENSE', '6c91ec82929f91ffa341a9928e5c98b44767c6a1bb8d7789edad88d3fa5681af'),
  ]
  if (pkg.name === 'libappindicator-sys') return [
    await license('tauri-apps/libappindicator-rs', 'LICENSE-APACHE', '954f335b8baf5e1a5748b3a1bf6eeb2ec0b28ae19813f02063d64be005765a76'),
    await license('tauri-apps/libappindicator-rs', 'LICENSE-MIT', 'd2c4a2667e88ca68ced937efa2768130e147896bcf8d9bcaaa7aeb19124a76ba'),
  ]
  if (pkg.name === 'dlopen2' || pkg.name === 'dlopen2_derive') return [
    await license('OpenByteDev/dlopen2', 'LICENSE', '26633be0c19e2e61e709a8c61d7fce2baa352ae3278d42846abe229a6bd68d4f'),
  ]
  if (pkg.repository === 'https://github.com/wravery/webview2-rs') return [
    await license('wravery/webview2-rs', 'LICENSE', '008f1b11c6d18763126e46b92fe95de75dc318df884a0aaa795a54ea53ad7aa7'),
  ]
  if (pkg.repository === 'https://github.com/madsmtm/objc2') {
    const records = [
      'Upstream explains package-specific licensing and the Apple SDK question in LICENSE.md.',
      await license('madsmtm/objc2', 'LICENSE.md', '1aa0a34224480ff916817aafd48263c880fe53a1d116261a7bb8c952ee0173ab'),
      std.mit,
    ]
    if (pkg.license.includes('Zlib')) {
      records.push(std.apache, await github('spdx/license-list-data/v3.27.0/text/Zlib.txt', '93bbf912f82f210f3f67f515f79f383103e90ffad00c5b518fcc49698b73f0d1'))
    }
    return records
  }
  throw Error('Missing upstream license for ' + pkg.name + ' ' + pkg.version)
}

async function rustComponents(metadata, std) {
  const lock = read('src-tauri/Cargo.lock')
  const project = metadata.packages.find(p => p.id === metadata.resolve.root)
  const rootSection = lock.split('[[package]]').find(s => s.includes('name = "' + project.name + '"\n'))
  const direct = new Set([...rootSection.matchAll(/^ "([^"]+)",$/gm)].map(m => m[1]))
  assert(direct.size && direct.has('tauri'))
  const packages = metadata.packages.filter(p => p.id !== project.id)
  const entries = []
  for (const pkg of packages) {
    assert(pkg.license && pkg.source?.startsWith('registry+'), 'Review crate ' + pkg.name)
    assert(lock.includes('name = "' + pkg.name + '"\nversion = "' + pkg.version + '"'), 'Stale cargo metadata for ' + pkg.name)
    const dir = path.dirname(pkg.manifest_path)
    const files = localNotices(dir, supplemental[pkg.name] || [])
    const notes = files.length ? files : await upstreamLicense(pkg, dir, std)
    const label = pkg.name + ' ' + pkg.version
    const lines = [
      label + '   |   ' + (direct.has(label) || direct.has(pkg.name) ? 'direct' : 'transitive') + '   |   ' + pkg.license,
      'https://crates.io/api/v1/crates/' + pkg.name + '/' + pkg.version + '/download',
    ]
    if (pkg.authors?.length) lines.push('Cargo authors  ·  ' + pkg.authors.join(', '))
    if (pkg.name === 'brotli-decompressor') lines.push('The crate archive supplies the BSD-3-Clause text.')
    if (pkg.name === 'ident_case') lines.push('The crate archive supplies the MIT text.')
    if (pkg.name === 'dunce') lines.push('The crate archive supplies the CC0 text.')
    entries.push([...lines, ...sourceCredits(dir), ...notes].join('\n'))
  }
  for (const name of direct) assert(packages.some(p => p.name === name || p.name + ' ' + p.version === name), 'Stale metadata, missing ' + name)
  return entries.sort()
}

function standardLibrary() {
  const base = process.env.RUSTUP_HOME || path.join(home, '.rustup')
  const doc = arg('--rust-doc-dir') || path.join(base, 'toolchains', 'stable-x86_64-pc-windows-gnu', 'share/doc')
  const copyright = path.join(doc, 'rust/COPYRIGHT-library.html')
  // On other hosts the Windows toolchain isn't normally present. Reuse
  // only the pinned Windows report and its individually verified notices.
  if (!fs.existsSync(copyright) && !cli.includes('--refresh') && !arg('--rust-doc-dir')) {
    const standard = old.match(/^Rust 1\.100\.1  ·  20ddd017[\s\S]*?(?=\n\n={80}\n6   License)/m)?.[0]
    assert(standard && hash(standard) === '6c5a49d68675ead9bdf1416d704249e67b600b0245bb9bcdb742b01fb9ad9528',
      'No verified release report. Pass --rust-doc-dir <Rust 1.100.1 Windows GNU sysroot>/share/doc')
    const top = old.split('\n6   License, copyright and attribution texts')[0]
    const lines = [...standard.split('\n'), ...top.split('\n').filter(line => /^\[[a-f0-9]{14}\] Rust 1\.100\.1 share\/doc\/(?:README|COPYING)/.test(line))]
    for (const line of lines) {
      const match = /^\[([0-9a-f]{14})\] (.+)$/.exec(line)
      if (!match) continue
      const digest = [...cache.keys()].find(key => key.startsWith(match[1]))
      assert(digest, 'Missing Rust text ' + line)
      assert.equal(reference(cache.get(digest), match[2]), line)
    }
    const gnu = [
      ['README.txt', '16e37d9e1ae87e5c41bb04684d01b2c2ed0ae2d0aef10e9e88551ce4c5faab01'],
      ['COPYING3', 'c3bc1fd94148c28485e8bab1d5a28edbc8e3870f2bd9be7127c68c8b7a0ea5df'],
      ['COPYING.RUNTIME', 'f130d9ea1a943d4c29b71d85c0dffc5d2eaa7737bb82af13a4856c508588deae'],
    ].map(([name, digest]) => reference(cache.get(digest), 'Rust 1.100.1 share/doc/' + name))
    return { standard, mit: lines.find(line => line.endsWith('/MIT.txt')), apache: lines.find(line => line.endsWith('/Apache-2.0.txt')), gnu }
  }
  assert(fs.existsSync(copyright), 'Pass --rust-doc-dir <Rust 1.100.1 Windows GNU sysroot>/share/doc')
  const html = read(copyright)
  assert.equal(hash(html), '626556344c12679d7cab2c1aa2ce80de01937b62c2c88c62f0650a469be18799', 'Review and repin the Rust standard library notices after a toolchain change')
  const local = file => reference(read(path.join(doc, file)), 'Rust 1.100.1 share/doc/' + file)
  const mit = local('rust/licenses/MIT.txt')
  const apache = local('rust/licenses/Apache-2.0.txt')
  const stdTexts = [mit, apache, ...['BSD-2-Clause', 'LLVM-exception', 'Unicode-3.0', 'ISC', 'NCSA'].map(id => local('rust/licenses/' + id + '.txt'))]
  const decode = s => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  const plain = s => decode(s.replace(/<[^>]+>/g, ''))
    .replace(/[ \t]+/g, ' ').replace(/[ \t]*\n[ \t\n]*/g, '\n').trim()
  const [header, ...packages] = html.split('<h3>')
  const preamble = plain(header.split('<h2 id="short-version">')[1].split('<h2 id="out-of-tree-dependencies">')[0])
  const out = []
  let details = 0
  for (const entry of packages) {
    const summaries = []
    for (const match of entry.matchAll(/<summary><code>([^<]+)<\/code><\/summary>\s*<pre>([\s\S]*?)<\/pre>/g)) {
      summaries.push(reference(decode(match[2]), decode(match[1])))
      details++
    }
    const info = plain(entry.split('<details>')[0]).replace(/^📦 /, '').replace(/\nNotices:$/, '')
    out.push([info, ...summaries].join('\n'))
  }
  assert.equal(packages.length, 141)
  assert.equal(details, 265)
  return {
    mit, apache,
    standard: [
      'Rust 1.100.1  ·  20ddd01716a87c0fcf06ae4752d85a4abc15bcdf',
      'https://github.com/rust-lang/rust/tree/20ddd01716a87c0fcf06ae4752d85a4abc15bcdf/library',
      'Source  ·  share/doc/rust/COPYRIGHT-library.html in the official Windows GNU toolchain.',
      'The standard library report includes other targets and tools. Some entries in the',
      'report provide only license identifiers, author information and source locations.',
      'Standard license templates reproduce the original placeholders where applicable.',
      ...stdTexts, '', preamble, '', 'Out-of-tree dependencies', '', out.join('\n\n'),
    ].join('\n'),
    gnu: ['README.txt', 'COPYING3', 'COPYING.RUNTIME'].map(local),
  }
}

function unpack(zip, predicate) {
  // NuGet packages are standard ZIP files. Read only the named members into
  // memory and validate them against known content hashes before use.
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  assert(end >= 0)
  const entries = new Map()
  let offset = zip.readUInt32LE(end + 16)
  for (let n = zip.readUInt16LE(end + 10); n > 0; n--) {
    assert.equal(zip.readUInt32LE(offset), 0x02014b50)
    const method = zip.readUInt16LE(offset + 10)
    const size = zip.readUInt32LE(offset + 20)
    const nameSize = zip.readUInt16LE(offset + 28)
    const name = zip.toString('utf8', offset + 46, offset + 46 + nameSize)
    const local = zip.readUInt32LE(offset + 42)
    offset += 46 + nameSize + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32)
    if (!predicate(name)) continue
    assert.equal(zip.readUInt32LE(local), 0x04034b50)
    assert(method === 0 || method === 8)
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
    const data = zip.subarray(start, start + size)
    entries.set(name, method === 0 ? data : inflateRawSync(data, { maxOutputLength: 8 * 1024 * 1024 }))
  }
  return entries
}

async function webview(metadata) {
  const version = '1.0.3800.47'
  const pkg = metadata.packages.find(p => p.name === 'webview2-com-sys')
  assert.equal(pkg?.version, '0.39.1', 'Re-check the WebView2 SDK version')
  const url = 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/' + version + '/microsoft.web.webview2.' + version + '.nupkg'
  const loader = '86545b66cdb0603bc26b626fb9ad610cb6e71f28d468f5ea66df23b03dda96d5'
  const members = {
    'LICENSE.txt': '0af8f1b807512aae39c2ac1aa4d0cae65cabecb6fd554b8439a5162a0d6eca55',
    'NOTICE.txt': 'ee9973a1c8ac4f0a7946197ebc458ed5fe3218f8b16707994599ca33be770de7',
  }
  const binary = 'build/native/x64/WebView2Loader.dll'
  const files = [path.join(path.dirname(pkg.manifest_path), 'x64/WebView2Loader.dll')]
  const release = arg('--loader') || 'src-tauri/target/release/WebView2Loader.dll'
  if (arg('--loader') || fs.existsSync(release)) files.push(release)
  for (const filename of files) assert.equal(hash(fs.readFileSync(filename)), loader, 'Unexpected SDK loader at ' + filename)
  if (cli.includes('--refresh') || Object.values(members).some(id => !cache.has(id))) {
    const zip = await download(url)
    assert.equal(hash(zip), '56c9f26bdd07916a2d1949fb58a5c7e434dfa1173577dca879206050c4e718db')
    const data = unpack(zip, name => Object.hasOwn(members, name) || name === binary)
    assert.equal(hash(data.get(binary)), loader)
    for (const [file, digest] of Object.entries(members)) {
      const text = clean(data.get(file).toString('utf8'))
      assert.equal(hash(text), digest)
      cache.set(digest, text)
    }
  }
  return [
    'Microsoft WebView2Loader.dll  ·  Windows x64  ·  ' + version,
    'Copyright Microsoft Corporation. All rights reserved.',
    'SDK package https://www.nuget.org/packages/Microsoft.Web.WebView2/' + version,
    'Archive ' + url,
    'SDK member ' + binary,
    'Cargo package webview2-com-sys ' + pkg.version + '  ·  x64/WebView2Loader.dll',
    'Loader SHA-256 ' + loader,
    'The Evergreen WebView2 Runtime is installed separately by Microsoft or its bootstrapper.',
    'Runtime distribution information https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution',
    ...Object.entries(members).map(([name, id]) => reference(cache.get(id), 'Microsoft.Web.WebView2/' + name)),
  ].join('\n')
}

async function installer(std) {
  const plugin = 'tauri-apps/nsis-tauri-utils/0e7fc3e4bb8abef88a58c2f8a0644c75bf4334ab/'
  const nsis = 'idleberg/nsis-plugin/34f57a6ae5a4bc454e2e4bbe837cab8272879e6c/'
  const mingw = 'mingw-w64/mingw-w64/9b3dd0125792fe94d16cacdc596dbd42fca1b369/'
  return [
    'Tauri CLI NSIS template · MIT',
    reference(read('node_modules/@tauri-apps/cli/LICENSE-MIT'), 'Tauri template / LICENSE-MIT'),
    '',
    'NSIS 3.13  ·  Windows installer and its bundled compressor notices',
    'https://nsis.sourceforge.io/',
    await github('NSIS-Dev/nsis/v313/COPYING', 'c4eb68804397647b882c2791b499afe54d0ac3ed1ed7fa6f4e935f6a6bacb118'),
    '',
    'nsis_tauri_utils 0.6.1  ·  MIT OR Apache-2.0',
    'https://github.com/tauri-apps/nsis-tauri-utils/releases/tag/nsis_tauri_utils-v0.6.1',
    await github(plugin + 'LICENSE_MIT', 'db6ab7da99a2c492c6f2dd5d529a98b77cca0b7bb1ae973d450d0bc783306333'),
    await github(plugin + 'LICENSE_APACHE-2.0', '4bf96504d6e83ce5c6fc7167f1795d9ceaa68e70ab86bc5d08ab93184262bbbe'),
    '',
    'nsis-plugin 0.1.2  ·  dependency declared in the installer plugin workspace',
    'https://crates.io/api/v1/crates/nsis-plugin/0.1.2/download',
    await github(nsis + 'LICENSE-MIT', '83215bac80887e2cbc3b768247de1085a9c44f452cc207183fba6e1ee3bdfb9a'),
    await github(nsis + 'LICENSE-APACHE', '85ad950cce8752f716dbf49be95b2639172cb49f291336d57f1fdc9989e38179'),
    '',
    'GNU runtime and MinGW-w64 14.0.0  ·  Windows GNU build',
    'https://github.com/mingw-w64/mingw-w64/tree/v14.0.0',
    'https://gcc.gnu.org/onlinedocs/gcc/Runtime-Library-Exception.html',
    'The compiler is a build tool. The accompanying GCC exception appears with its license text.',
    ...std.gnu,
    await github(mingw + 'COPYING', 'c5379d14edc29372f20b6461c8a2d6f85eaaabe61d7d0fbcf8fda9fdcf1af9b9'),
    await github(mingw + 'COPYING.MinGW-w64-runtime/COPYING.MinGW-w64-runtime.txt', '28507b5ba83c5222ecaa1abf9ebe632365173053a3c98af4deb10f962285091b'),
    await github(mingw + 'COPYING.MinGW-w64/COPYING.MinGW-w64.txt', 'cd756be3c1725b317672d30cb293cd1255e81b6fbb1f0b60e3c51b06e4056033'),
    await github(mingw + 'mingw-w64-libraries/winpthreads/COPYING', '76adbe9a06c7667a58b4216360038de21c37a9c4c03306aa52f2612b458a9600'),
  ].join('\n')
}

async function buildNotices() {
  const { productName, version } = json('src-tauri/tauri.conf.json')
  assert.equal(version, json('package.json').version, 'Check frontend and app release versions')
  assert(typeof productName === 'string' && productName.trim(), 'Missing productName')
  const web = webComponents()
  const metadata = cargoMetadata()
  const std = standardLibrary()
  const [crates, sdk, native] = await Promise.all([
    rustComponents(metadata, std), webview(metadata), installer(std),
  ])
  const header = (n, name) => ['='.repeat(80), n + '   ' + name, '='.repeat(80)].join('\n')
  const out = [
    productName + ' ' + version + '  ·  第三方声明与许可  ·  THIRD-PARTY NOTICES',
    '',
    '本清单随发行文件提供。方括号内是许可文本的索引，可在第 6 节按编号查找。',
    'Folby 的应用代码与第三方组件分别适用各自的条款。字体和图标的许可单独列出。',
    '清单涵盖构建与运行依赖，包含其他平台的条件依赖。各平台实际使用的组件可能不同。',
    '',
    'This inventory includes the npm production dependency closure, selected bundler',
    'helpers, and all locked Cargo packages resolved for the four targets listed below.',
    'It includes build-time and target-specific packages even where binary optimizations',
    'remove code. OS-provided libraries and separately installed runtimes are outside',
    'this inventory. License expressions reproduce upstream metadata. Alternative',
    'terms and separate notices retain their original scope. Cargo author fields',
    'are package metadata. Where present, source header credits are also included.',
    '',
    'Each [short ID] references a full text in section 6. IDs are the first 14 hex',
    'digits of its SHA-256 after UTF-8 decoding, LF normalization and outer trimming.',
    'Source archives for the Cargo packages, including MPL-2.0 components, are linked',
    'by exact version below. Package and build records are in package-lock.json,',
    'src-tauri/Cargo.lock and scripts/notices.mjs.',
    '',
    header(1, 'Web editor, publishing, icons and bundler helpers'),
    (web.entries.length - web.helperCount) + ' npm packages and ' + web.helperCount + ' build helper packages',
    '', web.entries.join('\n\n'), '',
    header(2, 'Cargo packages and sources'),
    crates.length + ' external packages',
    ...platforms,
    '', crates.join('\n\n'), '',
    header(3, 'Mathematical fonts'),
    '', fonts, '',
    header(4, 'Windows loader, installer and runtime notices'),
    '', sdk, '', native, '',
    header(5, 'Rust standard library and upstream third-party declarations'),
    '', std.standard, '',
    header(6, 'License, copyright and attribution texts'),
    texts.size + ' distinct records',
  ]
  for (const [, text] of [...texts].sort(([a], [b]) => compare(a, b))) {
    out.push('', '===== BEGIN TEXT ' + hash(text) + ' =====', text, '===== END TEXT =====')
  }
  const generated = out.join('\n')
  for (const [, text] of texts) assert(generated.includes('[' + hash(text).slice(0, 14) + ']'), 'Orphaned notice')
  output(noticeFile, generated)
  console.log(web.entries.length, 'web entries,', crates.length, 'Cargo entries,', texts.size, 'distinct texts')
}

if (!cli.includes('--fonts-only')) await buildNotices()
