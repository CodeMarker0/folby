// GFM cells contain inline text only. Treat a leading quote marker as a
// presentation hint in Folby without modifying the Markdown on disk.
export function quotePrefix(text: string): string {
  return /^>(?:[ \t]+(?=\S)|(?=[^\s=>\d]))/.exec(text)?.[0] ?? ''
}
