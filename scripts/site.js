import { resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises'
import { PNG } from 'pngjs'

const source = new URL('../public/', import.meta.url)
const site = new URL('../site/', import.meta.url)
const target = process.argv[2] ? pathToFileURL(resolve(process.argv[2]) + sep) : new URL('../dist/', import.meta.url)
await mkdir(new URL('art/', target), { recursive: true })
for (const file of ['app.js', 'versions.js', 'selection.js', 'style.css', 'inter.woff2', 'OFL.txt', 'logo.svg', 'robots.txt']) {
  await copyFile(new URL(file, source), new URL(file, target))
}
for (const file of ['pond.js', 'site.css', 'art/frog.png', 'art/paw.png', 'art/eye.png', 'pace.png']) {
  await copyFile(new URL(file, site), new URL(file, target))
}

await copyFile(new URL('../examples/pace/ridge.svg', site), new URL('art/ridge.svg', target))

// Share the real picker and dialogs with the local tool. Keep the marketing
// page and its illustration out of the installed package.
const viewer = await readFile(new URL('index.html', source), 'utf8')
const part = (a, b) => {
  const start = viewer.indexOf(a)
  const end = viewer.indexOf(b, start)
  if (start < 0 || end < 0) throw new Error('Missing viewer fragment: ' + a)
  return viewer.slice(start, end)
}
const fragments = {
  github: part('<svg viewBox="0 0 24 24" width="18"', '        GitHub'),
  character: await readFile(new URL('character.html', site), 'utf8'),
  wings: '<span class="wings" aria-hidden="true"><i></i><i></i></span>',
  copy: '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><rect x="8" y="8" width="13" height="13" rx="3"/><path d="M16 5V4a2 2 0 0 0-2-2H5a3 3 0 0 0-3 3v9a2 2 0 0 0 2 2h1"/></svg>',
  picker: part('<p id="loading"', '<div class="footnote">').replace('<section class="workspace"', '<section data-ui class="workspace"'),
  dialogs: part('<dialog id="modal"', '<svg id="tongue"'),
}
const markup = await readFile(new URL('index.html', site), 'utf8')
await writeFile(new URL('index.html', target), markup.replace(/<!--(\w+)-->/g, (_, key) => {
  if (!(key in fragments)) throw new Error('Unknown fragment ' + key)
  return fragments[key]
}))

// Most of the home screen stays the same in every preview. Send the original once
// and keep only pixels that changed in each of the different versions.
const sample = JSON.parse(await readFile(new URL('../examples/pace/versions.json', import.meta.url), 'utf8'))
const decode = url => PNG.sync.read(Buffer.from(url.split(',')[1], 'base64'))
const base = decode(sample.after)
function difference(url) {
  const png = decode(url)
  if (png.width !== base.width || png.height !== base.height) throw new Error('Mismatched preview size')
  for (let i = 0; i < png.data.length; i += 4) {
    if (png.data[i + 3] !== 255 || base.data[i + 3] !== 255) throw new Error('Expected opaque screenshots')
    if (png.data.readUInt32LE(i) === base.data.readUInt32LE(i)) png.data.writeUInt32LE(0, i)
  }
  return 'data:image/png;base64,' + PNG.sync.write(png).toString('base64')
}
for (const target of sample.targets) {
  for (const item of target.versions) if (item.image) item.image = difference(item.image)
}
sample.layers = true
await writeFile(new URL('pace.json', target), JSON.stringify(sample))
