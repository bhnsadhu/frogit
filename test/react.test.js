import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { PNG } from 'pngjs'
import { historyReview } from '../src/history.js'
import { appAddress, project } from '../src/project.js'
import { launch } from '../src/render.js'
import { serve } from '../src/server.js'

let browser
test.before(async () => { browser = await launch() })
test.after(async () => { await browser?.close() })

async function listen(t, handler) {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  return 'http://127.0.0.1:' + server.address().port
}

const file = 'app/Nav.tsx'
const component = (color, label, heading, handler) => [
  '"use client"',
  'export function Nav({ title }: { title: string }) {',
  '  return <nav><h1>' + heading + '</h1>',
  '    <button id="cta" className="bg-' + color + ' rounded-lg" onClick={' + handler + '}>' + label + '</button>',
  '    <a href="/help" style={{ color: "green", padding: 4 }}>Help</a>',
  '    <p className="duplicate">{title}</p>',
  '  </nav>',
  '}', '',
].join('\n')
const current = component('new', 'Save', 'Uncommitted heading', 'saveNow')
const restored = component('brand', 'Join', 'Uncommitted heading', 'saveNow')

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'frogit-react-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', [
    '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false',
    '-c', 'core.hooksPath=/dev/null', '-c', 'core.autocrlf=false', ...args,
  ], { cwd: root, encoding: 'utf8' }).trim()
  git('init', '-q', '--template=')
  await mkdir(join(root, 'app'))
  const write = text => writeFile(join(root, file), text)
  const read = () => readFile(join(root, file), 'utf8')
  await writeFile(join(root, 'app/theme.css'), '@import "tailwindcss"; @theme { --color-brand: #008080; }')
  await writeFile(join(root, 'app/Other.jsx'), 'export default () => <h1>Uncommitted heading</h1>')
  await write(component('brand', 'Join', 'Earlier page', 'oldHandler').replace('"green"', '"red"'))
  git('add', '.')
  git('commit', '-qm', 'Teal button')
  await write(component('new', 'Save', 'Latest heading', 'submit'))
  git('commit', '-qam', 'New design')
  await write(current)

  // The dev server supplies an empty shell. The button only exists after
  // the client script runs. Older utilities are absent from the built CSS.
  const requests = []
  const url = await listen(t, (req, res) => {
    requests.push(req.method + ' ' + req.url)
    if (req.url === '/styles.css') {
      res.writeHead(200, { 'Content-Type': 'text/css' })
      return res.end('button { border:0; width:160px; height:60px } .bg-new { background: red }')
    }
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(`<!doctype html><link rel="stylesheet" href="/styles.css"><body><div id="root"></div>
      <script>document.querySelector('#root').innerHTML = '<nav><h1>Uncommitted heading</h1>' +
      '<button id="cta" class="bg-new rounded-lg">Save</button>' +
      '<a href="/help" style="color:green; padding:4px">Help</a>' +
      '<p class="duplicate">One</p><p class="duplicate">Two</p></nav>'
      fetch('/do-not-submit', { method: 'POST' }).catch(() => {})</script>`)
  }) + '/shop?private=query'
  async function open(page) {
    const source = await project(root, { url, page, history: 20 })
    return historyReview(browser, source, { width: 640, height: 480 })
  }
  return { git, read, write, open, requests, root, url }
}

function color(version) {
  const png = PNG.sync.read(Buffer.from(version.image.split(',')[1], 'base64'))
  const { x, y } = version.box
  const index = 4 * ((Math.floor(y) + 15) * png.width + Math.floor(x) + 15)
  return [...png.data.subarray(index, index + 3)]
}

test('a hydrated route previews missing Tailwind utilities and saves only the selected TSX props and label', async t => {
  const { git, read, open, requests } = await fixture(t)
  const result = await open()
  const { model } = result
  assert.equal(model.page, '/shop')
  assert.equal(model.react, true)
  assert.ok(!JSON.stringify(model).includes('private=query'))
  assert.ok(!JSON.stringify(model).includes('saveNow'))
  assert.deepEqual(model.targets.map(target => target.name), ['Save', 'Help'])
  assert.equal(model.targets[0].file, file)
  const before = requests.slice()
  const { versions } = await result.versions(0)
  assert.deepEqual(versions.map(item => item.title), ['Current', 'Teal button'])
  assert.deepEqual(color({ ...versions[0], image: model.after }), [255, 0, 0])
  assert.deepEqual(color(versions[1]), [0, 128, 128])
  assert.deepEqual(requests, before)
  assert.ok(!requests.some(req => req.startsWith('POST')))
  assert.equal(await read(), current)
  const session = await serve(result)
  t.after(() => session.close())
  const page = await browser.newPage({ viewport: { width: 1320, height: 860 }, reducedMotion: 'reduce' })
  t.after(() => page.close())
  await page.goto(session.url)
  await page.getByRole('button', { name: 'See versions of button · Save' }).click()
  await page.getByRole('button', { name: /Teal button/ }).click()
  assert.equal(await page.locator('#file').textContent(), file + ':4')
  assert.equal(await read(), current)
  await page.locator('#restore').click()
  await page.locator('#undo:enabled').waitFor()
  assert.equal(await read(), restored)
  assert.equal(await readFile(join(model.kept.backup, file), 'utf8'), current)
  assert.equal(git('diff', '--cached', '--name-only'), '')
  await page.reload()
  await page.locator('#undo').click()
  await page.locator('#targets').waitFor()
  assert.equal(await read(), current)
})

test('scoping resolves duplicate source matches, repeated nodes stay excluded and newer edits block restores', async t => {
  const { git, write, read, open, root, url } = await fixture(t)
  const result = await open(file)
  assert.deepEqual(result.model.targets.map(t => t.name), ['Uncommitted heading', 'Save', 'Help'])
  const { versions } = await result.versions(2)
  assert.equal(versions.length, 2)
  const restore = () => result.restore(2, versions[1].id)
  await restore()
  assert.equal(await read(), current.replace('"green"', '"red"'))
  await result.undo()
  await write(current + '// another edit\n')
  await assert.rejects(restore(), /changed/)
  assert.equal(await read(), current + '// another edit\n')
  git('add', file)
  await assert.rejects(restore(), /staged/)
  const source = await project(root, { url, history: 1, page: file })
  assert.equal(await source.timeline[0].read('app/Other.jsx'), null)
  assert.equal(await source.working('app/Other.jsx'), null)
  await source.working('app/theme.css')
  await assert.rejects(source.writerFor(['app/theme.css']), /reviewed/)
})

test('only explicit loopback app routes may execute and cross-origin redirects are blocked', async t => {
  for (const url of ['file:///page', 'https://example.org', 'http://localhost.example.org', 'http://user@localhost',
    'http://127.0.0.1@outside.invalid', 'http://0.0.0.0', 'data:text/html,hello', '']) {
    assert.throws(() => appAddress(url), /local app/)
  }
  assert.equal(appAddress('http://[::1]:3000'), 'http://[::1]:3000/')
  let reached = false
  const elsewhere = await listen(t, (_, res) => { reached = true; res.end('unrelated') })
  const url = await listen(t, (_, res) => res.writeHead(302, { Location: elsewhere }).end())
  const { root } = await fixture(t)
  const source = await project(root, { url, history: 1 })
  await assert.rejects(historyReview(browser, source), /local app/)
  assert.equal(reached, false)
})

test('dynamic props and differing link destinations or children cannot select a lookalike on another route', async t => {
  const { root, git } = await fixture(t)
  await writeFile(join(root, 'app/Other.jsx'), `
    export const Other = () => <main>
      <button className="px-4">Buy</button>
      <a href="/unused" className="link">{title}</a>
      <div className="flex"><p>Other</p></div>
    </main>
    export const Live = () => <button className={buttonStyles}>Buy</button>`)
  git('commit', '-qam', 'Two routes')
  const url = await listen(t, (_, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end('<button class="px-4">Buy</button><a href="/live" class="link">Live</a><div class="flex">Hello</div>')
  })
  const result = await historyReview(browser, await project(root, { url, history: 1 }))
  assert.deepEqual(result.model.targets, [])
})
