// This worker deliberately has no DOM or Tauri bridge. All diagram plugins
// are part of the local worker bundle and are loaded only for a diagram.
import { createMermaid } from 'mermaid/slim'
import flowchart from '@mermaid-js/diagram-flowchart'
import sequence from '@mermaid-js/diagram-sequence'
import classes from '@mermaid-js/diagram-class'
import state from '@mermaid-js/diagram-state'
import er from '@mermaid-js/diagram-er'
import gantt from '@mermaid-js/diagram-gantt'
import pie from '@mermaid-js/diagram-pie'
import journey from '@mermaid-js/diagram-journey'
import timeline from '@mermaid-js/diagram-timeline'
import mindmap from '@mermaid-js/diagram-mindmap'
import { checkSource, limits, type DiagramTheme } from './limits'

// Disable transport after local module loading. No document-derived URLs
// are used for imports, SVG resources or callbacks.
for (const key of [
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'WebTransport',
  'importScripts',
]) {
  Object.defineProperty(globalThis, key, { value: undefined, configurable: false, writable: false })
}

const renderer = createMermaid()
const ready = renderer.registerPlugins([
  flowchart,
  sequence,
  classes,
  state,
  er,
  gantt,
  pie,
  journey,
  timeline,
  mindmap,
])
function palette(theme: DiagramTheme) {
  const dark = theme === 'dark'
  const primary = dark ? '#452d27' : '#fff1eb'
  const edge = dark ? '#e89276' : '#c76348'
  const ink = dark ? '#f3e7e3' : '#3e302b'
  const line = dark ? '#c5bdb6' : '#685f59'
  const background = dark ? '#202122' : '#ffffff'
  return {
    background,
    primaryColor: primary,
    mainBkg: primary,
    primaryBorderColor: edge,
    nodeBorder: edge,
    primaryTextColor: ink,
    textColor: ink,
    nodeTextColor: ink,
    titleColor: ink,
    lineColor: line,
    secondaryColor: dark ? '#203e38' : '#e6f3ee',
    secondaryBorderColor: dark ? '#82b9a8' : '#4e8977',
    tertiaryColor: dark ? '#3c352a' : '#f9f2e3',
    tertiaryBorderColor: dark ? '#dab886' : '#ab8649',
    actorBkg: primary,
    actorBorder: edge,
    actorTextColor: ink,
    actorLineColor: line,
    signalColor: line,
    signalTextColor: ink,
    edgeLabelBackground: background,
    noteBkgColor: dark ? '#443b27' : '#fff5ce',
    noteTextColor: ink,
    noteBorderColor: dark ? '#c29f59' : '#bf9d3b',
  }
}
self.onmessage = async (event: MessageEvent<{ source: string; theme: DiagramTheme }>) => {
  try {
    const { source, theme } = event.data
    checkSource(source)
    await ready
    renderer.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      deterministic: true,
      linkSchemes: [],
      limits,
      output: { cssVariables: false, dataAst: false },
      theme: 'base',
      themeVariables: palette(theme),
      fontFamily: 'Segoe UI, Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif',
    })
    const { svg } = await renderer.render('diagram', source)
    if (new TextEncoder().encode(svg).length > limits.maxOutputLength)
      self.postMessage({ error: 'limit' })
    else self.postMessage({ svg })
  } catch (error) {
    // Never send parser stacks or the manuscript back as a UI message.
    const code = (error as { code?: string })?.code
    self.postMessage({
      error: code === 'LIMIT' ? 'limit' : code === 'UNSUPPORTED_DIAGRAM' ? 'unsupported' : 'syntax',
    })
  }
}
