import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises'
import { PNG } from 'pngjs'

const source = new URL('../public/', import.meta.url)
const target = new URL('../dist/', import.meta.url)
await mkdir(target, { recursive: true })
for (const file of ['index.html', 'app.js', 'selection.js', 'style.css', 'inter.woff2', 'OFL.txt', 'logo.svg', 'share.png', 'robots.txt']) {
  await copyFile(new URL(file, source), new URL(file, target))
}

// The record sleeve takes up most of each preview. Send the original once
// and keep only pixels that changed in each of the seven opaque captures.
const sample = JSON.parse(await readFile(new URL('sample.json', source), 'utf8'))
const decode = url => PNG.sync.read(Buffer.from(url.split(',')[1], 'base64'))
const base = decode(sample.model.before)
function difference(url) {
  const png = decode(url)
  if (png.width !== base.width || png.height !== base.height) throw new Error('Mismatched preview size')
  for (let i = 0; i < png.data.length; i += 4) {
    if (png.data[i + 3] !== 255 || base.data[i + 3] !== 255) throw new Error('Expected opaque screenshots')
    if (png.data.readUInt32LE(i) === base.data.readUInt32LE(i)) png.data.writeUInt32LE(0, i)
  }
  return 'data:image/png;base64,' + PNG.sync.write(png).toString('base64')
}
sample.model.after = difference(sample.model.after)
for (const preview of Object.values(sample.previews)) {
  if (preview.image) preview.image = difference(preview.image)
}
sample.layers = true
await writeFile(new URL('sample.json', target), JSON.stringify(sample))
