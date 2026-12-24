import { test, expect } from 'vitest'
import { builds, parseRelease, detectPlatform, repository, type Platform } from '../release'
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
