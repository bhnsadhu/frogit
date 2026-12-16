import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { project } from '../src/project.js'
import { launch } from '../src/render.js'
import { review } from '../src/review.js'
import { serve } from '../src/server.js'

test('keep one visual edit, undo after reload and protect newer typing in another file', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'frogit-keep-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', [
    '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false',
    '-c', 'core.hooksPath=/dev/null', '-c', 'core.autocrlf=false', ...args,
  ], { cwd })
  const html = join(cwd, 'index.html')
  const css = join(cwd, 'app.css')
  const basePage = '<!doctype html><link rel="stylesheet" href="app.css">' +
    '<button class="buy">Buy</button><button class="sell">Sell</button><p>Shop</p>'
  const baseStyle = 'body{margin:0}\nbutton{width:160px;height:90px;border:0}\n' +
    '.buy{background:red}\n.sell{background:blue}\n'
  git('init', '-q', '--template=')
  await writeFile(html, basePage)
  await writeFile(css, baseStyle)
  git('add', '.')
  git('commit', '-qm', 'Base page')

  const editedPage = basePage.replace('Shop', 'Café &amp; shop')
  const keptStyle = baseStyle.replace('red', 'green').replaceAll('\n', '\r\n')
  const editedStyle = keptStyle.replace('blue', 'gold')
  await writeFile(css, editedStyle)
  await writeFile(html, editedPage)
  async function checkFiles(style, page) {
    assert.deepEqual(await readFile(css), Buffer.from(style))
    assert.deepEqual(await readFile(html), Buffer.from(page))
    assert.equal(git('diff', '--cached', '--name-only').length, 0)
  }

  const browser = await launch()
  t.after(() => browser.close())
  const result = await review(browser, await project(cwd), { width: 640, height: 480 })
  const session = await serve(result)
  t.after(() => session.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const pickBuy = async () => {
    await page.locator('#targets').click({ position: { x: 40, y: 40 } })
    assert.match(await page.locator('#rows [aria-pressed="true"]').innerText(), /\.buy/)
    await page.locator('#keep:enabled').waitFor()
  }
  await page.goto(session.url)
  await pickBuy()
  await checkFiles(editedStyle, editedPage)
  await page.locator('#keep').click()
  await page.locator('#undo:enabled').waitFor()
  await checkFiles(keptStyle, basePage)

  await page.reload()
  await page.locator('#undo').click()
  await page.locator('#targets').waitFor()
  assert.ok(await page.locator('#undo').isHidden())
  await checkFiles(editedStyle, editedPage)

  // A stale unselected file must also prevent partial writes to app.css.
  await page.reload()
  await pickBuy()
  const newerPage = editedPage + '\n<p>Typed after review</p>'
  await writeFile(html, newerPage)
  await page.locator('#keep').click()
  await page.locator('#status').filter({ hasText: /changed/i }).waitFor()
  await checkFiles(editedStyle, newerPage)
  assert.deepEqual(errors, [])
})
