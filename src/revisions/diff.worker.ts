import { diff } from './diff'
self.onmessage = ({ data }: MessageEvent<{ current: string; saved: string }>) => {
  try {
    self.postMessage(diff(data.current, data.saved))
  } catch {
    self.postMessage(null)
  }
}
