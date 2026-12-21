import sharp from 'sharp'
import { writeFile } from 'node:fs/promises'
const directory = 'src-tauri/icons/'
const glyph = sharp('public/folby.svg', { density: 600 })
const pngs = await Promise.all(
  [16, 24, 32, 48, 64, 128, 256].map((size) => glyph.clone().resize(size).png().toBuffer()),
)
for (const [idx, name] of [
  [2, '32x32'],
  [5, '128x128'],
  [6, '128x128@2x'],
  [6, 'icon'],
])
  await writeFile(directory + name + '.png', pngs[idx])
const header = Buffer.alloc(6 + pngs.length * 16)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(pngs.length, 4)
let offset = header.length
for (const [i, buf] of pngs.entries()) {
  const entry = 6 + i * 16
  const size = buf.readUInt32BE(16) % 256
  header[entry] = header[entry + 1] = size
  header.writeUInt16LE(1, entry + 4)
  header.writeUInt16LE(32, entry + 6)
  header.writeUInt32LE(buf.length, entry + 8)
  header.writeUInt32LE(offset, entry + 12)
  offset += buf.length
}
await writeFile(directory + 'icon.ico', Buffer.concat([header, ...pngs]))
// macOS accepts a sequence of big-endian ICNS blocks containing PNG data.
const sizes = {
  icp4: 16,
  icp5: 32,
  icp6: 64,
  ic07: 128,
  ic08: 256,
  ic09: 512,
  ic10: 1024,
  ic11: 32,
  ic12: 64,
  ic13: 256,
  ic14: 512,
}
function block(tag, data) {
  const hdr = Buffer.alloc(8)
  hdr.write(tag)
  hdr.writeUInt32BE(8 + data.length, 4)
  return Buffer.concat([hdr, data])
}
const icons = await Promise.all(
  Object.entries(sizes).map(async ([id, size]) =>
    block(id, await sharp('public/folby.svg', { density: 700 }).resize(size).png().toBuffer()),
  ),
)
await writeFile(directory + 'icon.icns', block('icns', Buffer.concat(icons)))
