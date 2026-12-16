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

test('the mobile demo can keep and undo Learnathon picks and export an applicable patch', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'frogit-landing-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const directory = join(folder, 'site')
  await run(process.execPath, ['scripts/site.js', directory], { cwd: root })
  const origin = await serve(t, directory)
  const browser = await launch()
  t.after(() => browser.close())
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', acceptDownloads: true,
  })
  page.setDefaultTimeout(8000)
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

  const selected = page.locator('#rows [aria-pressed="true"]')
  const download = page.locator('#download')
  for (const [target, id] of [['.f-browse', '2'], ['.f-ticket', '0'], ['.f-type', '1']]) {
    await page.locator(target).click()
    assert.equal(await selected.getAttribute('data-id'), id)
    assert.equal(await page.locator('[data-view="pick"]').getAttribute('aria-pressed'), 'true')
    assert.ok(await download.isEnabled())
    if (id === '2') {
      const [file] = await Promise.all([page.waitForEvent('download'), download.click()])
      assert.equal(file.suggestedFilename(), 'frogit.patch')
      const patch = join(folder, 'frogit.patch')
      await file.saveAs(patch)
      const { previews } = JSON.parse(await readFile(join(root, 'examples/learnathon/preview.json'), 'utf8'))
      assert.equal(await readFile(patch, 'utf8'), previews[id].patch)
      await run('git', ['apply', '--check', '--directory=examples/learnathon', patch], { cwd: root })
    }
    const image = async () => page.locator('#screen').getAttribute('src')
    const pick = await image()
    await page.getByRole('button', { name: 'Keep selected', exact: true }).click()
    assert.ok(await image() === pick)
    assert.equal(await page.locator('.patchhead h2').textContent(), 'Kept in demo')
    assert.ok(await page.locator('#backup').isHidden())
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    assert.ok(await image() !== pick)
    assert.equal(await page.locator('[data-view="after"]').getAttribute('aria-pressed'), 'true')
    assert.equal(await selected.count(), 0)
    assert.ok(await download.isDisabled())
  }
  assert.deepEqual(errors, [])
})
