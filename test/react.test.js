import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { applyPatch } from 'diff'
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
  assert.equal(versions[1].missing, undefined)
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
  await page.getByRole('button', { name: 'View changes' }).click()
  const changes = await page.locator('#modal .diff').innerText()
  assert.match(changes, /diff --git a\/app\/Nav.tsx b\/app\/Nav.tsx/)
  assert.match(changes, /\+.*bg-brand.*saveNow.*Join/)
  assert.doesNotMatch(changes, /oldHandler/)
  await page.locator('#close').click()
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

async function styledApp(t, { jsx, earlier = jsx, css, old, intermediate, filename, markup }) {
  const { root, git, read, write } = await fixture(t)
  const path = join(root, 'app', filename)
  const put = async (component, body, title) => {
    await write(component)
    await writeFile(path, body)
    git('add', '.')
    git('commit', '-qm', title)
  }
  await put(earlier, old, 'First look')
  if (intermediate) await put(earlier, intermediate, 'Intermediate look')
  await put(jsx, css, 'Current look')
  const url = await listen(t, (_, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end('<!doctype html>' + markup(path, css))
  })
  const open = async (width = 900) => historyReview(browser,
    await project(root, { url, page: file, history: intermediate ? 3 : 2 }), { width, height: 500 })
  return { open, read, write, git, path }
}

test('conditional helpers keep inactive code and respect existing Tailwind breakpoints', async t => {
  const jsx = 'export const Nav = () => <button id="buy" className={cn("md:h-[60px]", busy ? "h-[45px]" : "h-[44px]")}>Buy</button>'
  const css = '@layer utilities { .h-\\[44px\\] { height:44px } @media (min-width:48rem) { .md\\:h-\\[60px\\] { height:60px } } }'
  const { open, read } = await styledApp(t, {
    jsx, earlier: jsx.replace('45px', '99px').replace('44px', '34px').replace('>Buy', '>Old'),
    filename: 'sizes.css', css, old: css,
    markup: () => '<style>' + css + '</style><button id="buy" class="md:h-[60px] h-[44px]">Buy</button>' +
      '<button class="h-[34px]">Unrelated sibling</button>',
  })
  // At desktop size both versions must be 60px tall. Generating just the
  // missing 34px class would override the existing responsive declaration.
  const desktop = await open()
  assert.equal(desktop.model.targets[0].box.h, 60)
  assert.equal((await desktop.versions(0)).versions.length, 1)
  const mobile = await open(390)
  const { versions } = await mobile.versions(0)
  assert.deepEqual(versions.map(item => item.box.h), [44, 34])
  await mobile.restore(0, versions[1].id)
  assert.equal(await read(), jsx.replace('44px', '34px'))
  await mobile.undo()
  assert.equal(await read(), jsx)
})

test('a preview measures final geometry even when the live style animates height', async t => {
  const jsx = 'export const Nav = () => <button id="buy" className="tall">Buy</button>'
  const css = 'button { transition: height 2s; } .tall { height: 80px } .short { height: 65px }'
  const { open } = await styledApp(t, {
    jsx, earlier: jsx.replace('tall', 'short'), filename: 'motion.css', css, old: css,
    markup: () => '<style>' + css + '</style><button id="buy" class="tall">Buy</button>',
  })
  const { versions } = await (await open()).versions(0)
  assert.deepEqual(versions.map(v => v.box.h), [80, 65])
})

test('a removed global CSS class is reported before saving', async t => {
  const jsx = 'export const Nav = () => <button className="current">Join</button>'
  const css = '.current { background: red; padding: 30px }'
  const { open, read } = await styledApp(t, {
    jsx, earlier: jsx.replace('current', 'group peer/menu missing-link'), filename: 'now.css', css, old: css,
    markup: () => '<style>' + css + '</style><button class="current">Join</button>',
  })
  const review = await open()
  const { versions } = await review.versions(0)
  assert.deepEqual(versions[1].missing, ['missing-link'])
  assert.equal(await read(), jsx)
})

test('CSS Module saves only the verified rule and protects edits made while previewing', async t => {
  const jsx = 'import s from "./Nav.module.css"; export const Nav = () => <button className={s.join}>Join</button>'
  const css = '.join { background: blue; width: 120px; height: 55px; }\n.other { color: gold }\n'
  const expected = css.replace('blue', 'red')
  const { open, read, write, git, path } = await styledApp(t, {
    jsx, filename: 'Nav.module.css', css, old: expected.replace('gold', 'black'),
    markup: (path, css) => '<style data-vite-dev-id="' + path + '">' + css.replace('.join', '._join_4ukg2_1') +
      '</style><button class="_join_4ukg2_1">Join</button>',
  })
  const before = css + '/* in progress */\n'
  await writeFile(path, before)
  const review = await open()
  const { versions } = await review.versions(0)
  assert.equal(versions.length, 2)
  assert.deepEqual(versions[1].files, ['app/Nav.module.css'])
  assert.deepEqual(color(versions[1]), [255, 0, 0])
  const restore = () => review.restore(0, versions[1].id)
  const { kept } = await restore()
  assert.equal(await readFile(path, 'utf8'), before.replace('blue', 'red'))
  assert.equal(await readFile(join(kept.backup, 'app/Nav.module.css'), 'utf8'), before)
  assert.equal(await read(), jsx)
  assert.equal(git('diff', '--cached'), '')
  await review.undo()
  assert.equal(await readFile(path, 'utf8'), before)
  await write(jsx.replace('s.join', 's.other'))
  await assert.rejects(restore(), /changed/)
  assert.equal(await readFile(path, 'utf8'), before)
})

test('plain Vite styles require exact captured bytes and a unique selector', async t => {
  const jsx = 'export const Nav = () => <button className="join common">Join</button>'
  const css = '.join { background: blue; width: 140px; height: 60px; }\n.common { color: gold }'
  const { open, read, path } = await styledApp(t, {
    jsx, filename: 'base.css', css, old: css.replace('blue', 'red').replace('gold', 'white'),
    markup: (path, css) => '<style data-vite-dev-id="' + path + '">' + css + '</style>' +
      '<button class="join common">Join</button><p class="common">Keep this</p>',
  })
  const result = await open()
  const { versions } = await result.versions(0)
  assert.deepEqual(versions[1].files, ['app/base.css'])
  assert.deepEqual(color(versions[1]), [255, 0, 0])
  await result.restore(0, versions[1].id)
  assert.equal(await readFile(path, 'utf8'), css.replace('blue', 'red'))
  assert.equal(await read(), jsx)
  await result.undo()
  assert.equal(await readFile(path, 'utf8'), css)
  await writeFile(path, css + '\n/* server is behind */')
  assert.equal((await (await open()).versions(0)).versions.length, 1)
})

// The image gets its height from flex layout. A block figure still has a
// visible red box even when the blue image inside has shrunk to zero.
async function photoApp(t, { picture = false, display = 'block', earlierHeight = '100%', blankBetween = false } = {}) {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="100%" height="100%" fill="blue"/></svg>'
  const img = '<img alt="" src="data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') + '" />'
  const jsx = 'export const Photo = () => <figure className="photo">' + img + '</figure>'
  const earlier = picture ? jsx.replace(img, '<picture><source srcSet="/old.webp" />' + img + '</picture>') : jsx
  const parent = '.photo { display: flex; flex-direction: column; width: 120px; height: 80px; background: red; }\n'
  const child = '.photo img { display: block; width: 100%; height: 0; flex: 1; }\n'
  const sibling = '.caption { color: green; }\n'
  const prior = parent.replace('120px', '160px').replace('display: flex', 'display: ' + display)
  const priorChild = earlierHeight ? child.replace('height: 0', 'height: ' + earlierHeight) : ''
  const css = parent + child + sibling
  const app = await styledApp(t, {
    jsx, earlier, css, filename: 'photo.css', old: prior + priorChild + sibling.replace('green', 'orange'),
    intermediate: blankBetween ? prior + child + sibling : undefined,
    markup: (path, css) => '<style data-vite-dev-id="' + path + '">' + css + '</style>' +
      '<figure class="photo">' + img + '</figure><p class="caption">Keep me</p>',
  })
  const review = await app.open()
  const target = review.model.targets.findIndex(item => item.tag === 'figure')
  const { versions } = await review.versions(target)
  assert.deepEqual(color({ ...versions[0], image: review.model.after }), [0, 0, 255])
  const expected = prior + (display === 'block' ? priorChild : child) + sibling
  return { ...app, review, target, versions, jsx, css, expected }
}

for (const picture of [false, true]) {
  test('Vite restores the image rule needed by a block figure' + (picture ? ' across a removed picture wrapper' : ''), async t => {
    const { review, target, versions, read, path, git, jsx, css, expected } = await photoApp(t, { picture })
    assert.equal(versions.length, 2)
    const choice = versions[1]
    assert.equal(choice.box.w, 160)
    assert.deepEqual(color(choice), [0, 0, 255])
    assert.deepEqual(choice.files, ['app/photo.css'])
    assert.equal(applyPatch(css, review.diff(target, choice.id).patch), expected)
    assert.equal(await readFile(path, 'utf8'), css)
    const { kept } = await review.restore(target, choice.id)
    assert.equal(await readFile(path, 'utf8'), expected)
    assert.equal(await readFile(join(kept.backup, 'app/photo.css'), 'utf8'), css)
    assert.equal(await read(), jsx)
    assert.equal(git('diff', '--cached'), '')
    await review.undo()
    assert.equal(await readFile(path, 'utf8'), css)
    assert.equal(git('status', '--porcelain'), '')
  })
}

test('Vite skips a blank photo when no previous image rule can restore it', async t => {
  for (const earlierHeight of [null, '0px']) {
    const { versions } = await photoApp(t, { earlierHeight })
    assert.equal(versions.length, 1)
  }
})

test('Vite keeps an older visible photo when a newer blank version has the same parent rule', async t => {
  const { versions } = await photoApp(t, { blankBetween: true })
  assert.deepEqual(versions.map(v => v.title), ['Current', 'First look'])
  assert.deepEqual(color(versions[1]), [0, 0, 255])
})

test('Vite leaves the child rule alone when changing only the figure keeps its image visible', async t => {
  const { review, target, versions, css, expected } = await photoApp(t, { display: 'flex' })
  assert.equal(versions.length, 2)
  assert.deepEqual(color(versions[1]), [0, 0, 255])
  assert.equal(applyPatch(css, review.diff(target, versions[1].id).patch), expected)
})
