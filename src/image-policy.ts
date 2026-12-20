export const imageDefaults = {
  imageHost: 'off' as 'off' | 'picgo' | 'multipart',
  picgoPort: 36677,
  postUrl: '',
  postField: 'file',
  postLink: '',
}
export type ImageSettings = typeof imageDefaults
export type ImageHost = {
  kind: 'picgo' | 'multipart'
  endpoint: string
  field?: string
  urlPath?: string
}
export function publicHttps(raw: string) {
  if (!raw || raw.length > 4096 || !/^(https:\/\/)/i.test(raw) || /[\s\\<>"#\x00-\x1f]/.test(raw)) return
  try {
    const url = new URL(raw)
    const host = url.hostname.replace(/\.$/, '')
    if (
      url.username ||
      url.password ||
      !host ||
      !host.includes('.') ||
      url.port === '0' ||
      /@|%/.test(raw.slice(8).split(/[/?]/)[0])
    )
      return
    if (/(?:^|\.)(?:localhost|local|internal|home|lan|test|invalid)$/i.test(host)) return
    if (/^(?:127|10|0|169\.254|192\.168|172\.(?:1[6-9]|2\d|3[01]))\./.test(host)) return
    return url.href
  } catch {
    return
  }
}
export function endpoint(raw: string) {
  return !raw.includes('?') && raw.length <= 2048 && publicHttps(raw) ? raw : ''
}
export function safeField(raw: string) {
  return /^[a-zA-Z0-9_[\].-]{1,80}$/.test(raw) ? raw : ''
}
export function safeSelector(raw: string) {
  return raw.length <= 256 && !/[\x00-\x1f?#&=]/.test(raw) ? raw : ''
}
export function normalizeHost(settings: ImageSettings) {
  if (!['picgo', 'multipart'].includes(settings.imageHost)) settings.imageHost = 'off'
  if (
    !Number.isSafeInteger(settings.picgoPort) ||
    settings.picgoPort < 1024 ||
    settings.picgoPort > 65535
  )
    settings.picgoPort = imageDefaults.picgoPort
  settings.postUrl = endpoint(settings.postUrl)
  settings.postField = safeField(settings.postField) || imageDefaults.postField
  settings.postLink = safeSelector(settings.postLink)
}
export function destination(settings: ImageSettings): ImageHost | undefined {
  if (settings.imageHost === 'picgo')
    return { kind: 'picgo', endpoint: 'http://127.0.0.1:' + settings.picgoPort + '/upload' }
  if (settings.imageHost === 'multipart' && endpoint(settings.postUrl))
    return {
      kind: 'multipart',
      endpoint: settings.postUrl,
      field: settings.postField,
      urlPath: settings.postLink,
    }
}
