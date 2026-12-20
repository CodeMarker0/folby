import { createElement, type IconNode } from 'lucide'

export function iconButton(icon: IconNode, label: string, click: () => void) {
  const el = document.createElement('button')
  el.type = 'button'
  el.className = 'qy-icon-button'
  el.title = label
  el.setAttribute('aria-label', label)
  el.append(createElement(icon, { width: 16, height: 16, 'stroke-width': 1.75, 'aria-hidden': 'true' }))
  el.onmousedown = (event) => event.preventDefault()
  el.onclick = (event) => {
    event.preventDefault()
    click()
  }
  return el
}
