// Run with node scripts/stress.js. This synthetic localhost fixture exercises
// the Git, TSX, browser and writer paths without needing a framework install.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { historyReview } from '../src/history.js'
import { project } from '../src/project.js'
import { launch } from '../src/render.js'

const start = performance.now()
const elapsed = since => ((performance.now() - since) / 1000).toFixed(2) + 's'
const root = mkdtempSync(join(tmpdir(), 'frogit-stress-'))
const git = (args, input) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
  cwd: root, encoding: 'utf8', input,
  env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, GIT_ALLOW_PROTOCOL: '',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
}).trim()
const component = 'app/Cart.tsx', moduleFile = 'app/Cart.module.css'
const repeated = 1000
const controls = Array.from({ length: 24 }, (_, i) => 'Action ' + i)
// Two successive revisions have different class names and identical pixels.
const colors = ['#fa7061', '#123456', '#123456', '#ff8800', '#117733', '#7090bd']
const current = colors.length - 1
const theme = '@import "tailwindcss"; @theme { ' +
  colors.map((color, i) => '--color-paint-' + i + ': ' + color + ';').join(' ') + ' }'
const button = (id, name) => '<button data-testid="action-' + id + '">' + name + '</button>'
const excluded = [
  '<button className="twin">Two files</button>',
  '<button className={computed}>Computed</button>',
  '<button className={active ? "same" : "same"}>Ambiguous branch</button>',
  '<button className="hidden">Hidden</button>',
  '<a href="/other">Other route</a>',
  '<button id="collision">Duplicate</button>',
]
function cart(buy, badge = buy, revision = buy) {
  return [
    'import styles from "./Cart.module.css"',
    'export function Cart({ active }: { active: boolean }) { return <>',
    '  <button id="buy" className="bg-paint-' + buy + '" onClick={handler' + revision + '}>Buy</button>',
    '  <button id="badge" className={cn("pill", active ? "bg-paint-' + badge + '" : "off-' + revision + '")}>Badge</button>',
    '  <button className={styles.panel}>Details</button>',
    ...controls.map((name, i) => button(i, name)), ...excluded,
    '  {items.map(item => <button key={item.id} className="row">{item.name}</button>)}',
    '</> }',
    '// Local notes 🛒 ' + revision, '',
  ].join('\r\n')
}
const styles = (i, note = i) => '.panel { background-color: ' + colors[i] + ' }\n/* Sibling ' + note + ' */\n'

// fast-import avoids hundreds of fixture setup processes. Every twentieth
// commit introduces a design and the other 95 only update an unrelated file.
function seed() {
  git(['init', '--quiet', '--template=', '--initial-branch=main'])
  const data = text => 'data ' + Buffer.byteLength(text) + '\n' + text + '\n'
  let stream = ''
  const put = (name, text) => { stream += 'M 100644 inline ' + name + '\n' + data(text) }
  for (let i = 0; i < 100; i++) {
    stream += 'commit refs/heads/main\ncommitter Test <test@example.invalid> ' + (1700000000 + i) + ' +0000\n' + data('Revision ' + i)
    if (!i) {
      put('app/theme.css', theme)
      put('app/Other.jsx', excluded[0] + '\nexport const Other = () => <button className="computed">Computed</button>')
      for (let j = 0; j < 254; j++) {
        put('app/pages/Route' + j + '.tsx', 'export default function Route' + j + '() { return ' +
          '<button className="row">Route ' + j + '</button> }\n')
      }
    }
    if (i % 20 === 0) {
      put(component, cart(i / 20))
      put(moduleFile, styles(i / 20))
    }
    put('notes.txt', String(i))
    stream += '\n'
  }
  git(['fast-import', '--quiet'], stream + 'done\n')
  git(['read-tree', 'HEAD'])
  git(['checkout-index', '--all'])
  writeFileSync(join(root, component), cart(current))
  writeFileSync(join(root, moduleFile), styles(current))
  writeFileSync(join(root, 'notes.txt'), 'unrelated staged work')
  git(['add', 'notes.txt'])
  writeFileSync(join(root, 'notes.txt'), 'unrelated unstaged work')
}

// Simulate the current route's client-rendered HTML, independently from the
// tracked JSX. Earlier background utilities are deliberately absent.
const html = `<!doctype html><style>
  body { margin: 0; display: grid; grid-template-columns: repeat(8, 116px); gap: 4px }
  button { width: 116px; height: 36px; border: none; border-radius: 0 }
  .hidden { display: none }
  .bg-paint-${current} { background-color: ${colors[current]} }
  ._panel_x1_1 { background-color: ${colors[current]} }
</style><body>
  <button id="buy" class="bg-paint-${current}">Buy</button>
  <button id="badge" class="pill bg-paint-${current}">Badge</button>
  <button class="_panel_x1_1">Details</button>
  ${controls.map((name, i) => button(i, name)).join('')}
  <button class="twin">Two files</button><button class="computed">Computed</button>
  <button class="same">Ambiguous branch</button><button class="hidden">Hidden</button>
  <a href="/actual">Other route</a><button id="collision">Duplicate</button>
  <script>
    for (let i = 0; i < ${repeated}; i++) {
      const row = document.createElement("button")
      row.className = "row"
      row.textContent = "Item " + i
      document.body.append(row)
    }
  </script>
  <button id="collision">Duplicate</button>`

const decode = url => PNG.sync.read(Buffer.from(url.split(',')[1], 'base64'))
function checkPixels(original, version, color) {
  const png = version.image ? decode(version.image) : original
  const { x, y, w, h } = version.box
  const sample = 4 * ((y + 5) * png.width + x + 5)
  assert.equal(png.data.toString('hex', sample, sample + 3), color.slice(1), version.title)
  if (!version.image) return
  for (let row = y; row < y + h; row++) {
    const offset = 4 * (row * png.width + x)
    original.data.copy(png.data, offset, offset, offset + 4 * w)
  }
  assert.ok(png.data.equals(original.data), version.title + ' changed pixels outside the target')
}

const server = createServer((request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html)
})
let browser
try {
  seed()
  const index = git(['write-tree'])
  const files = new Map(git(['ls-files']).split('\n').map(name => [name, readFileSync(join(root, name))]))
  function checkTree(changed, expected) {
    assert.equal(git(['write-tree']), index, 'Staging changed')
    for (const [name, bytes] of files) {
      const wanted = name === changed ? Buffer.from(expected) : bytes
      assert.ok(readFileSync(join(root, name)).equals(wanted), 'Unexpected bytes in ' + name)
    }
  }
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port
  browser = await launch()
  const before = performance.now()
  const source = await project(root, { url, history: 100 })
  const review = await historyReview(browser, source, { width: 980, height: 540 })
  const { targets, commits, after } = review.model
  assert.equal(commits, 100)
  assert.equal(source.components.length, 256)
  console.log('Synthetic fixture with', commits, 'commits,', source.components.length, 'JSX/TSX files and', repeated, 'repeated rows')
  console.log('Discovery took', elapsed(before), 'in Chromium', browser.version())
  const lines = cart(current).split('\r\n')
  const expected = new Set(['Buy', 'Badge', 'Details', ...controls].map(name =>
    [component, lines.findIndex(line => line.includes('>' + name + '</button>')) + 1, name].join(':')))
  const count = expected.size
  const extra = targets.filter(t => !expected.delete([t.file, t.line, t.name].join(':')))
  console.log('Targets matched', count - expected.size, 'of', count, '· missed', expected.size, '· false positives', extra.length)
  assert.deepEqual([...expected], [])
  assert.deepEqual(extra, [])

  const original = decode(after)
  for (const [name, file, restored] of [
    ['Buy', component, cart(0, current, current)],
    ['Badge', component, cart(current, 0, current)],
    ['Details', moduleFile, styles(0, current)],
  ]) {
    const target = targets.findIndex(t => t.name === name)
    const begin = performance.now()
    const { versions } = await review.versions(target)
    const duration = elapsed(begin)
    assert.deepEqual(versions.map(v => v.title), ['Current', 'Revision 99', 'Revision 79', 'Revision 59', 'Revision 19'])
    for (const [i, design] of [current, 4, 3, 2, 0].entries()) checkPixels(original, versions[i], colors[design])
    checkTree()
    const { kept } = await review.restore(target, versions.at(-1).id)
    checkTree(file, restored)
    assert.ok(readFileSync(join(kept.backup, file)).equals(files.get(file)), 'Backup mismatch')
    await review.undo()
    checkTree()
    console.log(name, '·', versions.length, 'distinct looks in', duration, '· pixels, save, backup, undo and index verified')
  }
  console.log('Passed in', elapsed(start), 'including setup')
} finally {
  server.close()
  server.closeAllConnections()
  await browser?.close()
  rmSync(root, { force: true, recursive: true })
}
