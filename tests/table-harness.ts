import { type Page } from '@playwright/test'
import type { MarkdownEditor } from '../src/editor'

declare global {
  interface Window {
    tableEditor: MarkdownEditor
    tableEvents: string[]
  }
}

export async function mount(page: Page, text: string, pictures = false) {
  await page.goto('/src/editor/editor.css?direct')
  await page.setContent(`<!doctype html>
    <meta charset="utf-8"><link rel="icon" href="data:,">
    <style>
      html,body,#editor{margin:0;height:100%}
      :root{--paper-width:720px;--font-size:17px;--line-height:1.85;--font-body:system-ui;
        --text:#252525;--accent:#c35330;--border:#ddd;--muted:#767676;--bg:#fff}
    </style><div id="editor"></div>`)
  await page.evaluate(
    async ([sample, pictures]) => {
      const path = '/src/editor/index.ts'
      const mod: typeof import('../src/editor') = await import(path)
      window.tableEvents = []
      window.tableEditor = new mod.MarkdownEditor(document.querySelector('#editor')!, {
        text: sample,
        onLink: (href) => window.tableEvents.push(href),
        resolveImage: (src) => {
          window.tableEvents.push(src)
          if (!pictures) return ''
          const canvas = document.createElement('canvas')
          canvas.width = 160
          canvas.height = 78
          const ctx = canvas.getContext('2d')!
          ctx.fillStyle = '#6c8f91'
          ctx.fillRect(0, 0, 160, 78)
          return canvas.toDataURL()
        },
      })
    },
    [text, pictures] as const,
  )
}

export const source = (page: Page) => page.evaluate(() => window.tableEditor.text)
export const events = (page: Page) => page.evaluate(() => window.tableEvents)
