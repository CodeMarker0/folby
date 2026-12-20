import { processor, type Request } from './analysis'
let process = processor()
self.onmessage = ({ data }: MessageEvent<Request | null>) => {
  if (data === null) process = processor()
  else self.postMessage(process(data))
}
