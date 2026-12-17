import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { PNG } from 'pngjs'
import { historyReview } from '../src/history.js'
import { project } from '../src/project.js'
import { launch } from '../src/render.js'
import { serve } from '../src/server.js'

let browser
test.before(async () => { browser = await launch() })
test.after(async () => { await browser?.close() })

const html = (label, title = 'Store') => '<!doctype html><link rel="stylesheet" href="store.css">' +
  '<h1>' + title + '</h1><button id="buy">' + label + '</button><button>Help</button>\n'
const css = (button, heading = 'black') => 'h1 { color: ' + heading + ' }\n' +
  'button { width: 150px; height: 80px; border: 0 }\n#buy { background: ' + button + ' }\n'

async function shop(t) {
  const root = await mkdtemp(join(tmpdir(), 'frogit-shop-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', [
    '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false',
    '-c', 'core.hooksPath=/dev/null', '-c', 'core.autocrlf=false', ...args,
  ], { cwd: root, encoding: 'utf8' }).trim()
  git('init', '-q', '--template=')
  async function edit(page, style, subject) {
    await writeFile(join(root, 'index.html'), page)
    await writeFile(join(root, 'store.css'), style)
    if (!subject) return
    git('add', '.')
    git('commit', '-qm', subject)
    return git('rev-parse', 'HEAD')
  }
  async function check(page, style, dir = root) {
    assert.equal(await readFile(join(dir, 'index.html'), 'utf8'), page)
    assert.equal(await readFile(join(dir, 'store.css'), 'utf8'), style)
    assert.equal(git('diff', '--cached', '--name-only'), '')
  }
  async function open() {
    return historyReview(browser, await project(root, { history: 20 }), { width: 640, height: 400 })
  }
  return { edit, check, open }
}

function buttonColor(url, box) {
  const png = PNG.sync.read(Buffer.from(url.split(',')[1], 'base64'))
  const offset = ((Math.floor(box.y) + 8) * png.width + Math.floor(box.x) + 8) * 4
  return [...png.data.subarray(offset, offset + 3)]
}

test('button history deduplicates rendered versions, restores only that element and protects newer work', async t => {
  const { edit, check, open } = await shop(t)
  await edit(html('Buy'), css('#f00'), 'Original')
  const red = await edit(html('Buy'), css('red'), 'Name the same color')
  await edit(html('Order'), css('blue'), 'Blue checkout')
  const blue = await edit(html('Order', 'New store'), css('blue'), 'Rename the store')
  await edit(html('Checkout'), css('green'), 'Green checkout')
  const page = html('Checkout', 'Uncommitted heading')
  const style = css('green', 'purple')
  await edit(page, style)

  const review = await open()
  const { model } = review
  assert.equal(model.commits, 5)
  assert.equal(model.blocked, 0)
  const target = model.targets.findIndex(item => item.name === 'Checkout')
  assert.ok(target >= 0)
  const { versions } = await review.versions(target)
  assert.deepEqual(versions.map(v => v.revision), [undefined, blue, red])
  assert.deepEqual(buttonColor(model.after, versions[0].box), [0, 128, 0])
  assert.deepEqual(buttonColor(versions[1].image, versions[1].box), [0, 0, 255])
  assert.deepEqual(buttonColor(versions[2].image, versions[2].box), [255, 0, 0])
  await check(page, style)

  const choice = versions[2].id
  const { kept } = await review.restore(target, choice)
  await check(html('Buy', 'Uncommitted heading'), css('red', 'purple'))
  await check(page, style, kept.backup)
  await assert.rejects(review.restore(target, versions[1].id), /undo/i)
  await review.undo()
  await check(page, style)

  const newer = style + 'footer { color: pink }\n'
  await edit(page, newer)
  await assert.rejects(review.restore(target, choice), /changed/i)
  await check(page, newer)
})

test('a clean checkout supports restore and undo via the private API with version checks', async t => {
  const { edit, check, open } = await shop(t)
  const old = await edit(html('Buy'), css('red'), 'Red')
  await edit(html('Buy'), css('green'), 'Green')
  const session = await serve(await open())
  t.after(() => session.close())
  const { origin, hash } = new URL(session.url)
  async function post(body, status = 200) {
    const response = await fetch(origin + '/api', {
      method: 'POST',
      headers: { origin, authorization: 'Bearer ' + hash.slice(1), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = await response.json()
    assert.equal(response.status, status, data.error)
    return data
  }
  const model = await post({ action: 'model' })
  const target = model.targets.findIndex(item => item.name === 'Buy')
  const { versions } = await post({ action: 'versions', target })
  assert.equal(versions[1].revision, old)
  const restore = { action: 'restore', target, choice: versions[1].id, version: model.version }
  const diff = { ...restore, action: 'diff' }
  await post({ ...diff, choice: '0'.repeat(64) }, 409)
  await post({ ...diff, path: 'index.html' }, 400)
  const { patch } = await post(diff)
  assert.match(patch, /diff --git a\/store\.css b\/store\.css/)
  assert.match(patch, /\+#buy \{ background: red \}/)
  assert.doesNotMatch(patch, /index\.html/)
  await post({ ...restore, choice: '0'.repeat(64) }, 409)
  await check(html('Buy'), css('green'))
  const saved = await post(restore)
  await post(diff, 409)
  assert.equal(saved.kept.choice, restore.choice)
  await post({ action: 'undo', version: model.version }, 409)
  await check(html('Buy'), css('red'))
  await post({ action: 'undo', version: saved.version })
  await check(html('Buy'), css('green'))
})

test('a browser click previews historical text and color, saves just the button and undoes after reload', async t => {
  const { edit, check, open } = await shop(t)
  await edit(html('Get it'), css('red'), 'Red button')
  await edit(html('Buy'), css('blue'), 'Blue button')
  await edit(html('Order', 'Latest heading'), css('green', 'purple'))
  const session = await serve(await open())
  t.after(() => session.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(15000)
  t.after(() => page.close())
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(session.url)
  const menu = page.getByRole('combobox', { name: 'Choose an element' })
  assert.equal(await menu.inputValue(), '-1')
  assert.equal(await page.locator('.version').count(), 0)
  await menu.selectOption('0')
  await page.locator('.version').first().waitFor()
  assert.equal(await page.locator('.history-target[aria-pressed=true]').getAttribute('data-id'), '0')
  await page.getByRole('button', { name: 'See versions of button · Order' }).click()
  const old = page.getByRole('button', { name: /Red button/ })
  await old.waitFor()
  assert.equal(await page.locator('.version').count(), 3)
  await old.click()
  await check(html('Order', 'Latest heading'), css('green', 'purple'))
  await page.locator('#restore').click()
  await page.locator('#undo:enabled').waitFor()
  await check(html('Get it', 'Latest heading'), css('red', 'purple'))
  await page.reload()
  await page.locator('#undo').click()
  await page.locator('#targets').waitFor()
  await check(html('Order', 'Latest heading'), css('green', 'purple'))
  assert.deepEqual(errors, [])
})

test('picking another element reads the saved page and protects the new session from older tabs', async t => {
  const { edit, check, open } = await shop(t)
  const page = '<link rel="stylesheet" href="store.css"><svg><text class="title" y="50">Sale</text></svg><button id="buy">Buy</button>'
  const sheet = (fill, color) => '.title { fill: ' + fill + ' }\n' + css(color)
  await edit(page, sheet('blue', 'red'), 'First design')
  await edit(page, sheet('green', 'gray'), 'Updated design')
  const review = await open()
  review.model.canRestart = true
  const session = await serve({ ...review, restart: open })
  t.after(() => session.close())
  const { origin, hash } = new URL(session.url)
  const post = async (body, expected = 200) => {
    const result = await fetch(origin + '/api', {
      method: 'POST', headers: { origin, authorization: 'Bearer ' + hash.slice(1), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    assert.equal(result.status, expected)
    return result.json()
  }
  async function choose(name, version) {
    const model = await post({ action: 'model' })
    assert.equal(model.version, version)
    const target = model.targets.findIndex(item => item.name === name)
    assert.ok(target >= 0)
    const { versions } = await post({ action: 'versions', target })
    assert.equal(versions.length, 2)
    return post({ action: 'restore', version, target, choice: versions[1].id })
  }
  await choose('Sale', 0)
  await check(page, sheet('blue', 'gray'))
  await post({ action: 'restart', version: 1 })
  await post({ action: 'undo', version: 1 }, 409)
  await choose('Buy', 2)
  await check(page, sheet('blue', 'red'))
  await post({ action: 'undo', version: 3 })
  await check(page, sheet('blue', 'gray'))
})
