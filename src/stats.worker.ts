import { processor, type Request } from './analysis'

const documents = new Map<string, ReturnType<typeof processor>>()
self.onmessage = ({ data }: MessageEvent<Request | { forget: string }>) => {
  if ('forget' in data) {
    documents.delete(data.forget)
    return
  }
  let process = documents.get(data.id)
  if (!process) {
    process = processor()
    documents.set(data.id, process)
  }
  self.postMessage(process(data))
}
