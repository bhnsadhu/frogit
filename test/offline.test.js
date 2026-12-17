import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { launch } from '../src/render.js'

test('the standalone mobile demo previews and downloads every patch offline with reduced motion', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'frogit-offline-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const output = join(folder, 'Offline demo', 'Frogit.html')
  const script = fileURLToPath(new URL('../scripts/offline.js', import.meta.url))
  await promisify(execFile)(process.execPath, [script, output], { cwd: folder })
  const { model, previews } = JSON.parse(await readFile(new URL('../public/sample.json', import.meta.url), 'utf8'))

  const browser = await launch()
  t.after(() => browser.close())
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', offline: true, acceptDownloads: true,
  })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('request', req => { if (/^https?:/.test(req.url())) errors.push(req.url()) })
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  await page.goto(pathToFileURL(output).href)
  await page.locator('.workspace').waitFor()
  assert.ok(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches))
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

  const button = name => page.getByRole('button', { name, exact: true })
  const rows = page.locator('#rows button')
  const targets = page.locator('#targets')
  async function checkScreen(expected) {
    const src = await page.locator('#screen').evaluate(async image => {
      await image.decode()
      return image.currentSrc
    })
    assert.ok(src === expected, 'The rendered comparison must match the chosen preview')
  }
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async value => { window.copied = value } },
  }))
  await button('Run locally').click()
  for (const command of ['npx github:bhnsadhu/frogit', 'npx github:bhnsadhu/frogit demo',
    'npx github:bhnsadhu/frogit --url http://localhost:3000']) {
    await button('Copy ' + command).click()
    assert.equal(await page.evaluate(() => window.copied), command)
  }
  await page.keyboard.press('Escape')
  await button('Original').click()
  assert.ok(await targets.isHidden())
  await checkScreen(model.before)
  await button('All edits').click()
  assert.ok(await targets.isVisible())
  await checkScreen(model.after)

  for (const ids of [[0, 1, 2], [0], [1], [2], [1, 0], [2, 0], [2, 1]]) {
    if (ids.length === 3) await button('Select all').click()
    else {
      // Hit the actual scaled preview, then combine it with a sidebar selection.
      const { x, y, w, h } = model.changes[ids[0]].boxes[0]
      const rect = await targets.boundingBox()
      await targets.click({ position: {
        x: (x + w / 2) * rect.width / model.width,
        y: (y + h / 2) * rect.height / model.height,
      } })
      if (ids.length === 2) await rows.nth(ids[1]).click()
    }
    const key = ids.toSorted().join(',')
    const expected = previews[key]
    const selected = await rows.evaluateAll(items => items.map(item => item.getAttribute('aria-pressed')))
    assert.deepEqual(selected, model.changes.map(c => String(ids.includes(c.id))), key)
    assert.equal(await button('Your pick').getAttribute('aria-pressed'), 'true')
    await checkScreen(expected.image ?? model.after)
    const [download] = await Promise.all([page.waitForEvent('download'), button('Download patch').click()])
    assert.equal(download.suggestedFilename(), 'frogit.patch')
    assert.equal(await text(await download.createReadStream()), expected.patch, key)
    await button('Clear').click()
    assert.ok(await button('Download patch').isDisabled())
    assert.ok(await button('Your pick').isDisabled())
    assert.equal(await button('All edits').getAttribute('aria-pressed'), 'true')
  }

  assert.equal(await page.locator('#frog .pupils').getAttribute('transform'), null)
  assert.equal(await page.locator('#tongue path').first().getAttribute('d'), null)
  assert.ok(await page.locator('#caught').isHidden())
  assert.deepEqual(errors, [])
})
