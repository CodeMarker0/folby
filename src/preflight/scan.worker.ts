import { scan } from './scan'
self.onmessage = (event: MessageEvent<string>) => {
  try {
    self.postMessage(scan(event.data))
  } catch {
    self.postMessage(null)
  }
}
