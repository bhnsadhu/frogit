import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { createInterface } from 'node:readline'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { applyPatch } from 'diff'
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

const compact = text => text.replace(/\s+/g, '')

async function exercise(browser, url, { mobile = false, local = false } = {}) {
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(10000)
  const { origin } = new URL(url)
  const { targets } = JSON.parse(await readFile(join(root, 'examples/pace/versions.json'), 'utf8'))
  const source = await readFile(join(root, 'examples/pace/Home.css'), 'utf8')
  const errors = []
  const actions = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  await page.route(/^https?:/, route => {
    const request = route.request()
    const location = new URL(request.url())
    if (location.origin !== origin) {
      errors.push('Unexpected request to ' + location.href)
      return route.abort()
    }
    if (location.pathname === '/api') actions.push(request.postDataJSON().action)
    return route.continue()
  })
  await page.goto(url)
  await page.locator('.workspace').waitFor()
  await page.evaluate(() => document.fonts.ready)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.equal(await page.locator('#file').textContent(), 'Pace / Home')
  const screen = page.locator('#screen')
  const rect = await screen.boundingBox()
  assert.ok(rect.width > 0 && rect.height > rect.width)
  const press = control => mobile ? control.tap() : control.click()
  async function checkInstruction(id, choice = 0) {
    if (local) return
    const lead = await page.locator('#lead').innerText()
    for (const [i, target] of targets.entries()) {
      assert.equal(lead.includes(target.name), i === id, lead)
    }
    if (choice) assert.ok(lead.includes(targets[id].versions[choice].title), lead)
  }
  await checkInstruction(2)
  await page.locator('.element-menu').selectOption('0')
  await checkInstruction(0)
  const code = page.locator('#sample-code')
  if (mobile && await code.isHidden()) await press(page.getByRole('button', { name: 'Show code' }))
  assert.ok(await code.isVisible())
  await press(code.getByRole('button', { name: 'Show styles for Workout card' }))
  await checkInstruction(1)
  assert.equal(await page.locator('.element-menu').inputValue(), '1')
  assert.equal(await page.locator('.history-target[aria-pressed=true]').getAttribute('data-id'), '1')

  const image = () => screen.getAttribute('src')
  const current = await image()
  for (const id of local ? [2] : [0, 1, 2]) {
    const { versions } = targets[id]
    if (!local) {
      await press(page.locator('[data-catch="' + id + '"]'))
      assert.equal(await page.locator('.element-menu').inputValue(), String(id))
      await checkInstruction(id)
    }
    await page.locator('.element-menu').selectOption(String((id + 1) % targets.length))
    const target = page.locator('.history-target[data-id="' + id + '"]')
    const box = await target.boundingBox()
    const phone = await screen.boundingBox()
    assert.ok(box.x >= phone.x && box.y >= phone.y && box.x + box.width <= phone.x + phone.width &&
      box.y + box.height <= phone.y + phone.height, targets[id].name + ' should fit the phone')
    await press(target)
    await checkInstruction(id)
    assert.equal(compact(await code.locator('[aria-pressed=true]').textContent()), compact(versions[0].css))
    assert.equal(await page.locator('#versions .version').count(), 4)
    assert.equal(compact(await code.textContent()), compact(source))
    const unique = new Set([current])
    const choices = mobile ? [1, 2, 3] : [1]
    for (const choice of choices) {
      await press(page.locator('[data-choice="' + choice + '"]'))
      await checkInstruction(id, choice)
      const pick = await image()
      unique.add(pick)
      const preview = applyPatch(source, versions[choice].patch)
      assert.equal(compact(await code.textContent()), compact(preview))
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      if (choice === 1) {
        await press(page.getByRole('button', { name: 'View changes' }))
        assert.equal(compact(await page.locator('#modal .diff').textContent()), compact(versions[choice].patch))
        await press(page.locator('#close'))
      }
      await press(page.getByRole('button', { name: 'Use this version' }))
      await checkInstruction(id, choice)
      assert.ok(await image() === pick)
      assert.equal(compact(await code.textContent()), compact(preview))
      assert.ok(await page.locator('#backup').isHidden())
      await press(page.getByRole('button', { name: 'Undo', exact: true }))
      await checkInstruction(id)
      assert.ok(await image() === current)
      assert.equal(compact(await code.textContent()), compact(source))
      assert.ok(await page.locator('#restore').isDisabled())
    }
    assert.equal(unique.size, choices.length + 1)
  }
  assert.deepEqual(actions, local ? ['model'] : [])
  if (!local) {
    const skill = page.locator('.guide details').filter({ hasText: 'Frogit skill' })
    await press(skill.locator('summary'))
    assert.match(await skill.locator('pre').innerText(), /--skill frogit --global --copy/)
    assert.ok(await skill.locator('pre').evaluate(el => el.scrollWidth <= el.clientWidth))
  }
  assert.deepEqual(errors, [])
  await page.close()
}

test('the static Pace demo previews, applies and undoes home screen styles without an API', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'frogit-landing-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const directory = join(folder, 'site')
  await run(process.execPath, ['scripts/site.js', directory], { cwd: root })
  const origin = await serve(t, directory)
  const browser = await launch()
  t.after(() => browser.close())
  await exercise(browser, origin, { mobile: true })
  await exercise(browser, origin)
})

test('frogit demo --no-open serves the Pace picker without sending file changes', { timeout: 60000 }, async t => {
  const child = spawn(process.execPath, ['bin/frogit.js', 'demo', '--no-open'], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
  })
  const closed = once(child, 'close')
  t.after(async () => {
    child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), 10000)
    try { await closed } finally { clearTimeout(timer) }
  })
  const lines = createInterface({ input: child.stdout })
  const [url] = await Promise.race([once(lines, 'line', { signal: t.signal }), closed.then(() => [])])
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/#[a-f0-9]{64}$/)
  const browser = await launch()
  t.after(() => browser.close())
  await exercise(browser, url, { local: true })
})
