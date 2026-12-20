import { t } from './i18n'
import { el } from './ui'
import { type ImageSettings, endpoint, safeField, safeSelector } from './image-policy'

export function imagePreferences(root: HTMLElement, s: ImageSettings, apply: () => void) {
  const choose = el('select', 'field')
  const provider = t('上传服务')
  choose.setAttribute('aria-label', provider)
  for (const [kind, label] of [
    ['off', t('禁用图床')],
    ['picgo', t('本机 PicGo')],
    ['multipart', 'HTTPS · multipart'],
  ]) {
    choose.add(new Option(label, kind, false, s.imageHost === kind))
  }
  const service = el('label', 'setting-row')
  service.append(el('strong', '', provider), choose)
  const details = el('section', 'host-details')
  root.append(
    el(
      'p',
      'host-intro',
      t('粘贴图片保存在文稿旁。右键单张图片可上传，打开文稿不会自动访问图床或远程图片。'),
    ),
    service,
    details,
  )
  choose.onchange = () => {
    s.imageHost = choose.value as ImageSettings['imageHost']
    render()
    apply()
  }
  function input(
    name: string,
    value: string,
    hint: string,
    change: (next: string) => boolean,
    limit = 256,
  ) {
    const label = el('label', 'host-row')
    const field = el('input', 'field')
    field.setAttribute('aria-label', name)
    field.autocomplete = 'off'
    field.spellcheck = false
    field.placeholder = hint
    field.value = value
    field.maxLength = limit
    const note = el('small', 'host-error', t('格式无效，当前值不会保存'))
    note.hidden = true
    field.oninput = () => {
      const valid = change(field.value.trim())
      field.setAttribute('aria-invalid', String(!valid))
      note.hidden = valid
      apply()
    }
    label.append(el('span', '', name), field, note)
    details.append(label)
    return field
  }
  function render() {
    details.replaceChildren()
    if (s.imageHost === 'picgo') {
      input(
        t('本机端口'),
        String(s.picgoPort),
        '36677',
        (v) => {
          const n = Number(v)
          if (!/^\d+$/.test(v) || n < 1024 || n > 65535) {
            s.picgoPort = 36677
            return false
          }
          s.picgoPort = n
          return true
        },
        5,
      ).inputMode = 'numeric'
      details.append(
        el('p', 'host-intro', t('请先启动 PicGo 的本地 HTTP 服务。仅连接 127.0.0.1 的 /upload 接口。')),
      )
    } else if (s.imageHost === 'multipart') {
      input(
        t('上传地址'),
        s.postUrl,
        'https://images.example.com/upload',
        (v) => {
          s.postUrl = endpoint(v)
          return !!s.postUrl || !v
        },
        2048,
      )
      input(
        t('文件字段'),
        s.postField,
        'file',
        (v) => {
          s.postField = safeField(v) || 'file'
          return !!safeField(v) || !v
        },
        80,
      )
      input(t('返回链接路径'), s.postLink, 'data.url  /  result[0]', (v) => {
        s.postLink = safeSelector(v)
        return !!s.postLink || !v
      })
      details.append(
        el(
          'p',
          'host-intro',
          t(
            '仅限公网 HTTPS，地址中请勿填写密钥或查询参数。路径留空时自动查找。上传时可输入 Bearer 令牌，令牌不写入设置。',
          ),
        ),
      )
    }
  }
  render()
}
