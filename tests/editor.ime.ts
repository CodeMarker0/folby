import { test, type Page } from '@playwright/test'

/** Chromium drives the browser's IME via CDP. WebKit's Playwright protocol
 * can't start an OS preedit. Replay the composition events on its actual
 * focused element, using DOM edits that CodeMirror must observe for itself.
 * Never set editor state, inject transactions or synthesize callbacks here. */
export async function compositionDriver(page: Page) {
  if (page.context().browser()?.browserType().name() === 'chromium') {
    const cdp = await page.context().newCDPSession(page)
    return {
      candidate: (text: string) =>
        cdp.send('Input.imeSetComposition', {
          text,
          selectionStart: text.length,
          selectionEnd: text.length,
        }),
      commit: (text: string) => cdp.send('Input.insertText', { text }),
      processKey: (code: string, down: boolean) =>
        cdp.send('Input.dispatchKeyEvent', {
          type: down ? 'rawKeyDown' : 'keyUp',
          code,
          key: 'Process',
          windowsVirtualKeyCode: 229,
        }),
    }
  }

  test.info().annotations.push({
    type: 'IME',
    description: 'CompositionEvent and InputEvent replay with DOM edits. No native candidate window.',
  })
  let draft = ''
  async function update(text: string, finish: boolean) {
    await page.evaluate(
      ({ previous, text, finish }) => {
        const el = document.activeElement
        if (!(
          el instanceof HTMLInputElement ||
          el instanceof HTMLTextAreaElement ||
          (el instanceof HTMLElement && el.isContentEditable)
        ))
          throw new Error('IME replay lost the native editable focus')
        const composition = (type: string, data: string) =>
          el.dispatchEvent(new CompositionEvent(type, { data, bubbles: true }))
        const input = (type: string, inputType: string, data: string | null) => {
          const event = new InputEvent(type, { bubbles: true, isComposing: true, inputType, data })
          if (event.inputType !== inputType)
            Object.defineProperty(event, 'inputType', { value: inputType })
          el.dispatchEvent(event)
        }
        let length = previous.length
        const replace = (type: string, value: string) => {
          input('beforeinput', type, value || null)
          if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
            const end = el.selectionEnd!
            const start = length ? end - length : el.selectionStart!
            if (length && el.value.slice(start, end) !== previous) throw new Error('Cell preedit moved')
            el.setRangeText(value, start, end, 'end')
          } else {
            const selection = window.getSelection()!
            const range = selection.getRangeAt(0)
            // At a wrapped line boundary WebKit can expose two DOM
            // positions for one caret: before a text node and offset zero
            // inside that same node. Preserve the logical offset.
            if (
              range.endOffset === 0 &&
              range.endContainer instanceof Text &&
              range.startContainer.childNodes[range.startOffset] === range.endContainer
            )
              range.collapse(false)
            if (!el.contains(range.startContainer) || !range.collapsed)
              throw new Error('Expected an editable caret')
            const end = range.startOffset
            let node = range.startContainer
            if (node instanceof Text) {
              if (length && node.data.slice(end - length, end) !== previous)
                throw new Error('Body preedit moved')
              node.replaceData(end - length, length, value)
              selection.collapse(node, end - length + value.length)
            } else {
              if (length) throw new Error('Body preedit lost its text node')
              node = document.createTextNode(value)
              range.insertNode(node)
              selection.collapse(node, value.length)
            }
          }
          input('input', type, value || null)
          length = value.length
        }
        if (!previous) {
          // Synthetic preedits are unknown to the browser's input method.
          // Reproduce its synchronous commit if a save or tab switch blurs
          // the focused edit control before compositionend.
          const lifecycle = new AbortController()
          const { signal } = lifecycle
          let latest = ''
          el.addEventListener(
            'compositionupdate',
            (event) => {
              latest = (event as CompositionEvent).data
            },
            { signal },
          )
          el.addEventListener('compositionend', () => lifecycle.abort(), { signal })
          el.addEventListener('blur', () => composition('compositionend', latest), {
            signal,
            capture: true,
          })
          // WebKitGTK with IBus removes the input's selection immediately
          // before compositionstart. Exercise that ordering in table fields.
          const selected =
            el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
              ? el.value.slice(el.selectionStart!, el.selectionEnd!)
              : ''
          if (selected) replace('deleteByComposition', '')
          composition('compositionstart', selected)
        }
        if (finish) {
          replace('deleteCompositionText', '')
          if (text) replace('insertFromComposition', text)
          composition('compositionend', text)
        } else {
          composition('compositionupdate', text)
          replace('insertCompositionText', text)
        }
      },
      { previous: draft, text, finish },
    )
    draft = finish ? '' : text
  }
  return {
    candidate: (text: string) => update(text, !text),
    commit: (text: string) => update(text, true),
    processKey: (code: string, down: boolean) =>
      page.evaluate(
        ({ code, down, active }) => {
          const event = new KeyboardEvent(down ? 'keydown' : 'keyup', {
            key: 'Process',
            code,
            bubbles: true,
            cancelable: true,
            isComposing: active,
          })
          Object.defineProperty(event, 'keyCode', { value: 229 })
          document.activeElement!.dispatchEvent(event)
        },
        { code, down, active: !!draft },
      ),
  }
}
