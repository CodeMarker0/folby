import { chromium } from '@playwright/test'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { strict as assert } from 'node:assert'
const { productName, version } = JSON.parse(await readFile('src-tauri/tauri.conf.json', 'utf8'))
const folder = resolve(process.argv[2] || 'release')
const browser = await chromium.launch({ channel: process.env.CI ? undefined : 'chrome' })
try {
  for (const [name, lang] of [
    ['handbook', 'zh-CN'],
    ['guide_en', 'en'],
    ['guide_ja', 'ja'],
  ]) {
    const page = await browser.newPage({ offline: true })
    const requests = [],
      failures = []
    page.on('request', (r) => {
      if (/^https?:/i.test(r.url())) requests.push(r.url())
    })
    page.on('pageerror', (e) => failures.push(e.message))
    const path = resolve(folder, productName + '_' + version + '_' + name + '.html')
    await page.goto(pathToFileURL(path).href)
    const info = await page.evaluate(async () => {
      await Promise.all(Array.from(document.images, (img) => img.decode()))
      const targets = [...document.querySelectorAll('a[href^="#"]')].map((a) =>
        a.getAttribute('href').slice(1),
      )
      return {
        lang: document.documentElement.lang,
        images: document.images.length,
        sections: targets.length,
        missing: targets.filter((id) => !document.getElementById(id)),
        scripts: document.querySelectorAll('script,iframe,form,object').length,
        csp: document.querySelector('meta[http-equiv="Content-Security-Policy" i]')?.content,
      }
    })
    assert.equal(info.lang, lang)
    assert(info.csp?.includes("default-src 'none'"))
    assert.equal(info.scripts, 0)
    assert.deepEqual(info.missing, [])
    assert(info.sections >= 4)
    if (name === 'handbook') {
      assert(info.images >= 7)
      await page.locator('.book-nav a').nth(1).click()
      assert.equal(decodeURIComponent(new URL(page.url()).hash), '#h-编辑与排版')
    }
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      assert(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        name + ' unintended horizontal overflow at ' + width,
      )
    }
    assert.deepEqual(failures, [])
    assert.deepEqual(requests, [])
    console.log(name, info.sections, 'section links and', info.images, 'images verified offline')
    await page.close()
  }
} finally {
  await browser.close()
}
