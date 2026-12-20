import { test, expect } from 'vitest'
import { asSettings, defaults } from '../src/document'
import { destination, endpoint, ManualImages, publicHttps } from '../src/image-policy'
test('rejects secrets, mixed protocols, and internal targets in persisted endpoints', () => {
  const examples = [
    'file:///C:/x.png',
    'https://foo:SECRET@images.example.com/u',
    'http://example.com',
    'https://example.com/?key=SECRET',
    'https://example.com#SECRET',
    'https://localhost/a',
    'https://127.1',
    'https://10.2.3.4/',
    'https://xn--d1acufc.xn--p1ai\\@localhost',
    'https://img.local/',
    'https://0x7f000001/',
    'https://[::1]/',
    'https://img.example.com/<script>',
    'https://foo.example.com/' + 'a'.repeat(4096),
  ]
  for (const postUrl of examples) {
    expect(endpoint(postUrl), postUrl).toBe('')
    const s = asSettings({
      imageHost: 'multipart',
      postUrl,
      token: 'SECRET',
      postLink: '?token=SECRET',
      postField: 'a=b',
    })
    expect(JSON.stringify(s)).not.toContain('SECRET')
    expect(destination(s)).toBeUndefined()
    expect(s.postField).toBe('file')
  }
  expect(publicHttps('https://example.com/image.webp?v=2')).toBeTruthy()
})
test('opt-in transfer settings stay provider specific', () => {
  expect(destination(defaults)).toBeUndefined()
  const s = asSettings({
    imageHost: 'picgo',
    picgoPort: 12345,
    postField: 'file[]',
    postUrl: 'https://upload.example.com/',
    postLink: 'result[0].url',
  })
  expect(destination(s)).toEqual({ kind: 'picgo', endpoint: 'http://127.0.0.1:12345/upload' })
  s.imageHost = 'multipart'
  expect(destination(s)).toEqual({
    kind: 'multipart',
    endpoint: 'https://upload.example.com/',
    field: 'file[]',
    urlPath: 'result[0].url',
  })
  expect(asSettings({ picgoPort: 65536 }).picgoPort).toBe(36677)
})
test('remote previews are bounded, reusable only within their session and release handles', async () => {
  const cache = new ManualImages(8, 2)
  const controller = new AbortController()
  const a = new Blob(['one'])
  cache.add('a', a)
  const first = cache.get('a', controller.signal)
  expect(await (await fetch(first)).text()).toBe('one')
  cache.add('b', new Blob(['two']))
  cache.add('c', new Blob(['three']))
  expect(cache.has('a')).toBe(false)
  expect(cache.has('b')).toBe(true)
  cache.add('d', new Blob(['123456789']))
  expect(cache.has('d')).toBe(false)
  cache.clear()
  expect(cache.get('c', controller.signal)).toBe('')
  controller.abort()
  await expect(fetch(first)).rejects.toThrow()
})
