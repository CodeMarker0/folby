export const repository = 'https://github.com/CodeMarker0/folby'
export const latest = repository + '/releases/latest'
export const api = 'https://api.github.com/repos/CodeMarker0/folby/releases/latest'
export const builds = {
  windows: 'x64-setup.exe',
  portable: 'x64-portable.zip',
  windowsArm64: 'arm64-setup.exe',
  portableArm64: 'arm64-portable.zip',
  mac: 'universal.dmg',
  linux: 'amd64.deb',
} as const
export type Platform = keyof typeof builds
type ArmBuild = 'windowsArm64' | 'portableArm64'
interface Asset {
  url: string
  size: number
  sha256: string
}
export interface Release {
  tag: string
  published: string
  checksums: string
  assets: Record<Exclude<Platform, ArmBuild>, Asset> & Partial<Record<ArmBuild, Asset>>
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object') throw Error('Malformed release')
  return value as Record<string, unknown>
}
export function parseRelease(raw: unknown): Release {
  const r = object(raw)
  const tag = String(r.tag_name),
    published = String(r.published_at)
  if (
    r.draft !== false ||
    r.prerelease !== false ||
    !/^v?\d+\.\d+\.\d+$/.test(tag) ||
    !Number.isFinite(Date.parse(published)) ||
    !Array.isArray(r.assets)
  )
    throw Error('Expected a published stable release')
  const assets = r.assets.map(object)
  function find(name: string) {
    const matches = assets.filter((a) => a.name === name)
    const item = matches[0]
    const url = repository + '/releases/download/' + tag + '/' + name
    if (
      matches.length !== 1 ||
      item.state !== 'uploaded' ||
      item.browser_download_url !== url ||
      !Number.isSafeInteger(item.size) ||
      Number(item.size) <= 0
    )
      throw Error('Missing or untrusted release asset ' + name)
    return { size: Number(item.size), url, digest: String(item.digest) }
  }
  const sums = new Map<string, string>()
  for (const line of String(r.body).split(/\r?\n/)) {
    const match = /^([0-9a-f]{64})\s+\*?(\S+)$/i.exec(line.trim())
    if (match) sums.set(match[2], match[1].toLowerCase())
  }
  const files = {} as Release['assets']
  // Older stable releases have no ARM packages. A partial pair must fail
  // verification just like a missing x64 package.
  const prefix = 'Folby_' + tag.replace(/^v/, '') + '_'
  const hasArm = assets.some(
    (a) => a.name === prefix + builds.windowsArm64 || a.name === prefix + builds.portableArm64,
  )
  for (const platform of Object.keys(builds) as Platform[]) {
    if (!hasArm && (platform === 'windowsArm64' || platform === 'portableArm64')) continue
    const name = prefix + builds[platform]
    const { size, url, digest } = find(name)
    const sum = sums.get(name)
    const hash = /^sha256:([a-f0-9]{64})$/i.exec(digest)?.[1].toLowerCase() ?? sum
    if (!hash || (sum && hash !== sum)) throw Error('Missing or inconsistent SHA-256 for ' + name)
    files[platform] = { size, url, sha256: hash }
  }
  return { tag, published, checksums: find('SHA256SUMS.txt').url, assets: files }
}
export async function fetchRelease(token?: string) {
  const response = await fetch(api, {
    headers: {
      Accept: 'application/vnd.github+json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    credentials: 'omit',
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) throw Error('GitHub Releases ' + response.status)
  return parseRelease(await response.json())
}
export function detectPlatform(ua: string, platform: string, touches: number): Platform | undefined {
  if (/Android|iPhone|iPad|iPod|CrOS|Windows Phone/i.test(ua) || (/Mac/.test(platform) && touches > 1))
    return
  if (/Win/i.test(platform) || /Windows/i.test(ua))
    return /arm64|aarch64/i.test(platform + ' ' + ua) ? 'windowsArm64' : 'windows'
  if (/Mac/i.test(platform) || /Macintosh/i.test(ua)) return 'mac'
  if (/Linux/i.test(platform + ua) && !/aarch64|arm/i.test(platform + ua)) return 'linux'
}

export async function downloadPlatform(
  nav: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'> & {
    userAgentData?: {
      getHighEntropyValues: (keys: string[]) => Promise<{ architecture?: string; bitness?: string }>
    }
  },
): Promise<Platform | undefined> {
  const os = detectPlatform(nav.userAgent, nav.platform, nav.maxTouchPoints)
  if (os !== 'windows') return os
  // Architecture hints remain local. Win32 alone cannot distinguish ARM64
  // from Intel/AMD, and a 32-bit-only machine has no compatible package.
  try {
    const hints = await nav.userAgentData?.getHighEntropyValues(['architecture', 'bitness'])
    if (hints?.bitness === '32') return
    if (hints?.architecture === 'arm' || hints?.architecture === 'arm64') return 'windowsArm64'
    if (hints?.architecture === 'x86' && hints.bitness === '64') return 'windows'
  } catch {
    /* Browsers can decline high entropy hints. */
  }
  if (/Win64|AMD64|x86_64/i.test(nav.platform)) return 'windows'
}
