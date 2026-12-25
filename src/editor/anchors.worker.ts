import { indexAnchors } from './anchors'

self.onmessage = ({ data }: MessageEvent<{ text: string; start: number }>) => {
  self.postMessage(indexAnchors(data.text, data.start))
}
