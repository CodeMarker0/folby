import {
  CloudUpload,
  Copy,
  Download,
  Ellipsis,
  EyeOff,
  Image as ImageIcon,
  Settings2,
  Scan,
} from 'lucide'
import type { MarkdownEditor } from './editor'
import { destination, ManualImages, publicHttps, type ImageHost } from './image-policy'
import { imageBlob, local } from './media'
import { call } from './host'
import { progress } from './progress'
import type { Session } from './session'
import { t } from './i18n'
import { btn, confirmChoice, dialog, el, label, menu, notify, palette, type Items } from './ui'

function confirmUpload(src: string, host: ImageHost) {
  return new Promise<string | null>((resolve) => {
    const { root, content, close, show } = dialog(t('上传这张图片？'), 'image-transfer')
    content.append(
      el('p', '', t('图床会收到图片原件，可能包含拍摄地点等信息。成功后替换链接，保留本地文件。')),
    )
    for (const [caption, value] of [
      [t('本地图片'), src],
      [t('上传地址'), host.endpoint],
    ]) {
      const line = el('div', 'image-info')
      line.append(el('small', '', caption), el('code', '', value))
      content.append(line)
    }
    const token = el('input', 'field')
    token.placeholder = t('可选，仅用于本次上传')
    token.type = 'password'
    token.autocomplete = 'off'
    token.spellcheck = false
    token.maxLength = 4096
    const row = el('label', 'host-row')
    row.append(el('span', '', t('访问令牌')), token)
    const buttons = el('footer', 'buttons')
    const cancel = btn(t('取消'), undefined, close, '', t('取消'), 'secondary')
    cancel.autofocus = true
    buttons.append(
      cancel,
      btn(t('确认上传'), CloudUpload, () => root.close('upload'), '', t('确认上传'), 'primary', 15),
    )
    content.append(row, buttons)
    root.addEventListener('close', () => {
      resolve(root.returnValue === 'upload' ? token.value.trim() : null)
      token.value = ''
    })
    show()
  })
}

function showResult(url: string) {
  const { content, show } = dialog(t('图片已上传'), 'image-transfer')
  content.append(el('p', '', t('文稿已变化，未替换原链接。可以复制新链接后手动插入。')))
  const input = el('input', 'field')
  input.value = url
  input.readOnly = true
  input.setAttribute('aria-label', t('图片链接'))
  input.onfocus = () => input.select()
  const buttons = el('footer', 'buttons')
  buttons.append(
    btn(
      t('复制链接'),
      Copy,
      async () => {
        await navigator.clipboard.writeText(url)
        notify(t('已复制链接'))
      },
      '',
      t('复制链接'),
      'secondary',
    ),
  )
  content.append(input, buttons)
  show()
}

export class ImageTools {
  private remote = new ManualImages()
  private epoch = 0
  private hovered?: HTMLElement
  private trigger = btn('', Ellipsis, () => this.show(), '', '', 'image-actions')
  private uploading = false
  private fetching = false
  constructor(
    private editor: MarkdownEditor,
    private session: Session,
    private settings: () => void,
  ) {
    const root = editor.view.contentDOM
    const button = this.trigger
    button.hidden = true
    button.onmousedown = (e) => e.preventDefault()
    document.body.append(button)
    root.addEventListener('pointerover', (e) => {
      const box = (e.target as Element).closest<HTMLElement>('.qy-image[data-qy-src]')
      if (!box || !box.dataset.qySrc || document.querySelector('dialog[open]')) return
      if (this.hovered === box && !button.hidden) return
      this.hovered = box
      const rect = box.getBoundingClientRect()
      label(button, t('图片操作'))
      button.hidden = false
      const small = rect.width < 72 || rect.height < 56
      button.style.top = Math.max(4, rect.top + (small ? -12 : 9)) + 'px'
      button.style.left = Math.min(window.innerWidth - 38, rect.right - (small ? 12 : 41)) + 'px'
    })
    document.addEventListener('pointerover', (e) => {
      if (
        !button.hidden &&
        !button.contains(e.target as Node) &&
        !this.hovered?.contains(e.target as Node)
      )
        button.hidden = true
    })
    document.addEventListener('keydown', () => (button.hidden = true), true)
    editor.view.scrollDOM.addEventListener('scroll', () => (button.hidden = true), { passive: true })
    window.addEventListener('resize', () => (button.hidden = true))
    root.addEventListener(
      'contextmenu',
      (e) => {
        const box = (e.target as Element).closest<HTMLElement>('.qy-image[data-qy-src]')
        if (!box) return
        e.preventDefault()
        e.stopPropagation()
        this.hovered = box
        this.show(e.clientX, e.clientY)
      },
      true,
    )
  }
  reset() {
    this.epoch++
    this.remote.clear()
    this.hovered = undefined
    this.trigger.hidden = true
  }
  resolve(src: string, signal: AbortSignal) {
    return this.remote.get(src, signal)
  }
  list() {
    const boxes = Array.from(
      this.editor.view.contentDOM.querySelectorAll<HTMLElement>('.qy-image[data-qy-src]'),
    )
    if (!boxes.length) {
      notify(t('当前视图没有图片，请移到图片附近并退出源码模式'))
      return
    }
    palette(
      t('图片操作'),
      boxes.map((box) => ({
        name: box.querySelector('img')?.alt || box.textContent || t('图片'),
        glyph: ImageIcon,
        detail: box.dataset.qySrc,
        fn: () => {
          this.hovered = box
          this.show()
        },
      })),
    )
  }
  private show(x?: number, y?: number) {
    this.trigger.hidden = true
    const box = this.hovered
    const src = box?.dataset.qySrc
    if (!src || !box?.isConnected) return
    const rect = box.getBoundingClientRect()
    const range = this.editor.imageRange(box)
    const cached = this.remote.has(src)
    const remote = !!publicHttps(src)
    const items: Items = [
      !!box.querySelector('img[src]') && { name: t('放大查看'), glyph: Scan, fn: () => this.zoom(box) },
      remote &&
        !cached && {
          name: t('加载这张网络图片'),
          glyph: Download,
          disabled: this.fetching,
          fn: () => this.download(src),
        },
      remote &&
        cached && {
          name: t('清除网络预览'),
          glyph: EyeOff,
          fn: () => {
            this.remote.remove(src)
            this.editor.refreshImage(src)
          },
        },
      local(src) && {
        name: t('上传至图床'),
        glyph: CloudUpload,
        disabled: this.uploading,
        fn: async () => {
          if (!range || range.source !== src) {
            notify(t('引用式图片请先改成行内链接'))
            return
          }
          await this.upload(box, range)
        },
      },
      {
        name: t('复制图片地址'),
        glyph: Copy,
        fn: async () => {
          await navigator.clipboard.writeText(src)
          notify(t('已复制链接'))
        },
      },
      null,
      { name: t('图片与图床设置'), glyph: Settings2, fn: this.settings },
    ]
    menu(
      { x: x ?? Math.max(rect.left, rect.right - 30), y: y ?? Math.max(20, rect.top + 32) },
      items,
      'image-menu',
      true,
    )
  }
  private zoom(box: HTMLElement) {
    const original = box.querySelector('img')
    if (
      !original?.src ||
      !/^(?:blob:|data:image\/(?:jpeg|png|gif|bmp|webp|avif);base64,)/.test(original.src)
    )
      return
    const { content, show } = dialog(t('图片预览'), 'image-zoom')
    const preview = el('img')
    preview.alt = original.alt
    preview.src = original.src
    preview.onclick = () => preview.classList.toggle('actual')
    content.append(preview)
    show()
  }
  private async download(src: string) {
    const epoch = this.epoch
    if (this.fetching || !publicHttps(src)) return
    if (
      (await confirmChoice(
        t('从网络加载图片？'),
        t('这将向以下地址发送一次请求。仅在本页临时预览。') + '\n\n' + src,
        [t('加载图片'), t('取消')],
      )) !== 0 ||
      epoch !== this.epoch
    )
      return
    this.fetching = true
    const task = progress(t('正在加载图片…'), new URL(src).hostname)
    try {
      const image = imageBlob(await call<ArrayBuffer>('fetch_remote_image', { url: src }))
      if (epoch !== this.epoch) return
      this.remote.add(src, image)
      this.editor.refreshImage(src)
      notify(t('网络图片已载入'))
    } finally {
      task.close()
      this.fetching = false
    }
  }
  private async upload(box: HTMLElement, range: NonNullable<ReturnType<MarkdownEditor['imageRange']>>) {
    if (this.uploading) return
    const tab = this.session.active
    const { path, revision } = tab
    const target = destination(this.session.settings)
    if (!target) {
      this.settings()
      return
    }
    if (!path) {
      notify(t('请先保存文稿'))
      return
    }
    const epoch = this.epoch
    const unchanged = () =>
      epoch === this.epoch &&
      !this.session.closing &&
      this.session.active === tab &&
      path === tab.path &&
      revision === tab.revision &&
      !this.editor.composing
    const src = range.source
    const token = await confirmUpload(src, target)
    if (token === null) return
    if (!unchanged() || this.editor.imageRange(box)?.urlFrom !== range.urlFrom)
      throw Error(t('文稿已更改，请重试'))
    this.uploading = true
    const task = progress(t('正在上传图片…'), new URL(target.endpoint).hostname)
    try {
      const { url } = await call<{ url: string }>('upload_image', {
        request: { ...target, token, source: { kind: 'local', path, src } },
      })
      if (!publicHttps(url) || /[()]/.test(url)) throw Error(t('图床返回的图片链接无效'))
      if (!unchanged() || tab.busy || tab.saving || document.querySelector('dialog[open]')) {
        if (!this.session.closing) showResult(url)
        return
      }
      this.editor.view.dispatch({
        changes: { from: range.urlFrom, to: range.urlTo, insert: url },
        userEvent: 'input.upload',
      })
      if (document.activeElement === document.body || this.editor.view.hasFocus) this.editor.focus()
      notify(t('图片已上传，撤销可恢复本地链接'))
    } finally {
      task.close()
      this.uploading = false
    }
  }
}
