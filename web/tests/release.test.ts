import { test, expect } from 'vitest'
import {
  builds,
  parseRelease,
  detectPlatform,
  downloadPlatform,
  repository,
  type Platform,
} from '../release'
import snapshot from '../snapshot.json'
function fixture() {
  const files = Object.entries(snapshot.assets).map(([key, asset]) => ({
    name: 'Folby_' + snapshot.tag.replace(/^v/, '') + '_' + builds[key as Platform],
    browser_download_url: asset.url,
    digest: 'sha256:' + asset.sha256,
    size: asset.size,
    state: 'uploaded',
  }))
  return {
    draft: false,
    prerelease: false,
    tag_name: snapshot.tag,
    published_at: snapshot.published,
    assets: [
      ...files,
      {
        name: 'SHA256SUMS.txt',
        size: 100,
        digest: '',
        state: 'uploaded',
        browser_download_url: snapshot.checksums,
      },
    ],
  }
}
test('the checked-in fallback conforms to the same release policy', () => {
  expect(parseRelease(fixture())).toEqual(snapshot)
  expect(snapshot.checksums.startsWith(repository + '/releases/download/')).toBe(true)
})
test('older x64 releases work and the two optional ARM64 assets are verified together', () => {
  const raw = fixture()
  raw.assets = raw.assets.filter((a) => !a.name.includes('_arm64-'))
  const old = parseRelease(raw)
  expect(old.assets.windowsArm64).toBeUndefined()
  const add = (suffix: string) => {
    const name = 'Folby_' + snapshot.tag.replace(/^v/, '') + '_' + suffix
    raw.assets.push({
      name,
      size: 100,
      digest: 'sha256:' + 'a'.repeat(64),
      state: 'uploaded',
      browser_download_url: repository + '/releases/download/' + snapshot.tag + '/' + name,
    })
  }
  add(builds.windowsArm64)
  expect(() => parseRelease(raw)).toThrow()
  add(builds.portableArm64)
  const updated = parseRelease(raw)
  expect(updated.assets.windowsArm64?.url).toContain('_arm64-setup.exe')
  expect(updated.assets.portableArm64?.url).toContain('_arm64-portable.zip')
  expect(updated.assets.windows.url).toBe(old.assets.windows.url)
  add(builds.windowsArm64)
  expect(() => parseRelease(raw)).toThrow()
})

test.each([
  ['arm', '64', 'windowsArm64'],
  ['x86', '64', 'windows'],
  ['x86', '32', undefined],
  ['arm', '32', undefined],
  ['', '', undefined],
] as const)('selects a Windows build for %s %s', async (architecture, bitness, expected) => {
  const client = {
    userAgent: 'Windows NT 10.0; Win64; x64',
    platform: 'Win32',
    maxTouchPoints: 0,
    userAgentData: {
      getHighEntropyValues: async () => ({ architecture, bitness }),
    },
  }
  expect(await downloadPlatform(client)).toBe(expected)
})
test('declined Client Hints leave the architecture choice to the reader', async () => {
  const client = { userAgent: 'Windows NT 10.0; Win64; x64', platform: 'Win32', maxTouchPoints: 0 }
  expect(await downloadPlatform(client)).toBeUndefined()
  expect(
    await downloadPlatform({
      ...client,
      userAgentData: {
        getHighEntropyValues: async () => {
          throw Error('denied')
        },
      },
    }),
  ).toBeUndefined()
  expect(await downloadPlatform({ ...client, platform: 'Windows ARM64' })).toBe('windowsArm64')
})
test.each([
  { draft: true },
  { prerelease: true },
  { tag_name: 'v2.0.0-beta.1' },
  { assets: [] },
  { published_at: 'not-a-date' },
])('rejects unsafe metadata %o', (change) => {
  expect(() => parseRelease({ ...fixture(), ...change })).toThrow()
})
test('rejects non-project downloads and mismatched hashes', () => {
  const fake = fixture()
  fake.assets[0].browser_download_url = 'https://example.org/update.exe'
  expect(() => parseRelease(fake)).toThrow()
  const data = fixture()
  expect(() => parseRelease({ ...data, body: 'f'.repeat(64) + '  ' + data.assets[0].name })).toThrow()
})
test.each([
  ['Windows NT 10', 'Win32', 0, 'windows'],
  ['Macintosh', 'MacIntel', 0, 'mac'],
  ['Linux', 'Linux x86_64', 0, 'linux'],
  ['Macintosh', 'MacIntel', 5, undefined],
  ['Android Linux', 'Linux', 5, undefined],
  ['Linux arm64', 'Linux', 0, undefined],
] as const)('detects %s on %s', (ua, platform, touch, expected) => {
  expect(detectPlatform(ua, platform, touch)).toBe(expected)
})
