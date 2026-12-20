// Runs a disposable copy of the release binary with its own data and WebView2 profile.
import { launchDesktop, waitUntilExit, invoke, button } from './desktop-launch.mjs'
import { join, resolve } from 'node:path'
import { mkdir, mkdtemp, writeFile, copyFile } from 'node:fs/promises'

const build = resolve(process.argv[2] || 'src-tauri/target/release')
await mkdir('.dev', { recursive: true })
const home = await mkdtemp(resolve('.dev/native-'))
console.log('Sandbox', home)
const exe = join(home, 'Folby.exe')
try {
  await copyFile(join(build, 'Folby.exe'), exe)
} catch (error) {
  if (error.code !== 'ENOENT') throw error
  await copyFile(join(build, 'qiye.exe'), exe)
}
await copyFile(join(build, 'WebView2Loader.dll'), join(home, 'WebView2Loader.dll')).catch(() => {})
await writeFile(join(home, 'Folby.portable'), '')
const root = join(home, 'QiyeData', '栖页手记')
const documentPath = join(root, '湖上清晨.md')
const results = { runs: [], checks: [], errors: [] }
const record = (message) => {
  console.log(message)
  results.checks.push(message)
}

const launch = (...args) => launchDesktop({ exe, home, data: join(home, 'QiyeData'), results }, ...args)

export { home, exe, root, documentPath, results, record, launch, waitUntilExit, invoke, button }
