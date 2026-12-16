import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { text } from 'node:stream/consumers'
import test from 'node:test'
import { applyPatch, parsePatch } from 'diff'
import { example } from '../src/demo.js'
import { launch } from '../src/render.js'

async function startDemo(t) {
  const child = spawn(process.execPath, ['bin/frogit.js', 'demo', '--review', '--no-open'], {
    cwd: new URL('../', import.meta.url),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const closed = once(child, 'close')
  const stderr = text(child.stderr)
  t.after(async () => {
    const sent = child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), 10_000)
    try {
      const [code, signal] = await closed
      assert.ok(sent, await stderr)
      // Windows terminates the child directly instead of delivering SIGTERM.
      if (process.platform !== 'win32') assert.deepEqual([code, signal], [0, null], await stderr)
    } finally {
      clearTimeout(timer)
    }
  })
  const lines = createInterface({ input: child.stdout })
  const [url] = await Promise.race([
    once(lines, 'line', { signal: t.signal }),
    closed.then(() => []),
  ])
  if (!url) assert.fail('Demo exited before startup. ' + await stderr)
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/#[a-f0-9]{64}$/)
  return url
}

test('the live demo downloads just the clicked button edit after rapid reselection', { timeout: 60_000 }, async t => {
  const url = await startDemo(t)
  const browser = await launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true })
  page.setDefaultTimeout(10_000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.goto(url)
  const canvas = page.locator('#canvas')
  await canvas.waitFor()
  await page.evaluate(() => document.fonts.ready)
  assert.ok(await page.locator('#view').isDisabled())
  const { x, y, width, height } = await canvas.boundingBox()
  await page.mouse.click(x + width * 839 / 1080, y + height * 550 / 680)
  await page.locator('#view:enabled').waitFor()
  assert.equal(await page.locator('#rows [aria-pressed="true"]').getAttribute('data-id'), '2')

  // Hold the next request until the user has undone the second selection.
  // Deliver both real responses in reverse order to exercise stale previews.
  const held = Promise.withResolvers()
  await page.route('**/api', route => held.resolve(route), { times: 1 })
  const title = page.locator('#rows [data-id="1"]')
  await title.click()
  const delayed = await held.promise
  assert.ok(await page.locator('#download').isDisabled())
  await title.click()
  await page.locator('#view:enabled').waitFor()
  const finished = page.waitForEvent('requestfinished', request => request === delayed.request())
  await delayed.continue()
  await finished

  await page.locator('#view').click()
  await page.locator('#modal').waitFor()
  const additions = await page.locator('#modal .diff .add').allTextContents()
  await page.locator('#close').click()
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#download').click()])
  assert.equal(download.suggestedFilename(), 'frogit.patch')
  const patch = await text(await download.createReadStream())
  assert.deepEqual(additions, patch.split('\n').filter(line => line.startsWith('+')))
  assert.deepEqual(parsePatch(patch).map(file => file.newFileName), ['b/shop.css'])
  const { before, after } = (await example()).edits.get('shop.css')
  const buy = /^\.buy \{[^}]+\}/m
  assert.equal(applyPatch(before, patch), before.replace(buy, after.match(buy)[0]))
  assert.deepEqual(errors, [])
})
