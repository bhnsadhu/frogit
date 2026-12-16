import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { launch } from '../src/render.js'
import config from '../vercel.json' with { type: 'json' }

const run = promisify(execFile)
const root = fileURLToPath(new URL('../', import.meta.url))
const mime = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
}

async function serve(t, directory) {
  const headers = config.headers.find(rule => rule.source === '/(.*)').headers
  const server = createServer(async (req, res) => {
    const file = req.url === '/' ? 'index.html' : req.url.slice(1)
    const type = mime[extname(file)]
    if (!type || !/^(art\/)?[\w-]+\.\w+$/.test(file)) return res.writeHead(404).end()
    try {
      const body = await readFile(join(directory, file))
      for (const { key, value } of headers) res.setHeader(key, value)
      res.writeHead(200, { 'Content-Type': type }).end(body)
    } catch {
      res.writeHead(404).end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => {
    server.close(resolve)
    server.closeAllConnections()
  }))
  return 'http://127.0.0.1:' + server.address().port
}

test('the mobile demo previews, applies and undoes the Learnathon designs without an API', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'frogit-landing-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const directory = join(folder, 'site')
  await run(process.execPath, ['scripts/site.js', directory], { cwd: root })
  const origin = await serve(t, directory)
  const browser = await launch()
  t.after(() => browser.close())
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce', acceptDownloads: true,
  })
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  await page.route(/^https?:/, route => {
    const url = new URL(route.request().url())
    if (url.origin === origin && url.pathname !== '/api') return route.continue()
    errors.push('Unexpected request to ' + url.href)
    return route.abort()
  })
  await page.goto(origin)
  await page.locator('.workspace').waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

  const image = () => page.locator('#screen').getAttribute('src')
  const current = await image()
  for (const [target, id] of [['.f-browse', '2'], ['.f-ticket', '0'], ['.f-type', '1']]) {
    await page.locator(target).tap()
    assert.equal(await page.locator('.element-menu').inputValue(), id)
    await page.locator('.history-target[data-id="' + id + '"]').tap()
    assert.equal(await page.locator('#versions .version').count(), 4)
    const unique = new Set([current])
    for (const choice of [1, 2, 3]) {
      await page.locator('[data-choice="' + choice + '"]').tap()
      const pick = await image()
      unique.add(pick)
      await page.getByRole('button', { name: 'Use this version' }).tap()
      assert.ok(await image() === pick)
      assert.ok(await page.locator('#backup').isHidden())
      await page.getByRole('button', { name: 'Undo', exact: true }).tap()
      assert.ok(await image() === current)
      assert.ok(await page.locator('#restore').isDisabled())
    }
    assert.equal(unique.size, 4)
  }
  assert.deepEqual(errors, [])
})
