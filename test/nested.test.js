import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { historyReview } from '../src/history.js'
import { project } from '../src/project.js'
import { launch, renderer } from '../src/render.js'

let browser
test.before(async () => { browser = await launch() })
test.after(async () => { await browser?.close() })

test('a nested page restores and undoes a parent stylesheet without touching its local namesake', async t => {
  const root = await mkdtemp(join(tmpdir(), 'frogit-nested-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', [
    '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false',
    '-c', 'core.hooksPath=/dev/null', '-c', 'core.autocrlf=false', ...args,
  ], { cwd: root })
  git('init', '-q', '--template=')
  const page = 'pages #1/order now.html'
  const parent = join(root, 'styles.css')
  const local = join(root, 'pages #1/styles.css')
  await mkdir(join(root, 'pages #1'))
  await writeFile(join(root, page), '<link rel="stylesheet" href="../styles.css?v=2"><button id="buy">Buy</button>')
  await writeFile(local, '#buy { background: gold }\n')
  for (const color of ['red', 'blue']) {
    await writeFile(parent, '#buy { background: ' + color + ' }\n')
    git('add', '.')
    git('commit', '-qm', color)
  }
  const source = await project(root, { page, history: 2 })
  const review = await historyReview(browser, source, { width: 480, height: 320 })
  assert.equal(review.model.blocked, 0)
  const target = review.model.targets.findIndex(item => item.name === 'Buy')
  const { versions } = await review.versions(target)
  assert.deepEqual(versions.map(item => item.title), ['Current', 'red'])
  await review.restore(target, versions[1].id)
  assert.equal(await readFile(parent, 'utf8'), '#buy { background: red }\n')
  assert.equal(await readFile(local, 'utf8'), '#buy { background: gold }\n')
  await review.undo()
  assert.equal(await readFile(parent, 'utf8'), '#buy { background: blue }\n')
})

test('nested styles resolve imports relative to the sheet and fall back to the page folder for missing root assets', async () => {
  const page = 'public/index.html'
  const files = new Map([
    [page, '<link rel="stylesheet" href="css/main.css"><link rel="stylesheet" href="/theme.css">' +
      '<link rel="stylesheet" href="/size.css"><button>Buy</button>'],
    ['public/css/main.css', '@import "../button%20color.css";'],
    ['public/button color.css', 'button { color: red }'],
    ['theme.css', 'button { background: blue }'],
    ['public/theme.css', 'button { background: gold }'],
    ['public/size.css', 'button { font-size: 24px }'],
  ])
  const view = renderer(browser, { page, asset: file => files.get(file) }, { width: 480, height: 320 })
  await view.draw(new Map(), async tab => {
    const styles = await tab.evaluate(() => {
      const style = getComputedStyle(document.querySelector('button'))
      return [style.color, style.backgroundColor, style.fontSize]
    })
    assert.deepEqual(styles, ['rgb(255, 0, 0)', 'rgb(0, 0, 255)', '24px'])
  })
  assert.equal(view.blocked.size, 0)
})
