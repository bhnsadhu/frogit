import { readFile, writeFile } from 'node:fs/promises'
import postcss from 'postcss'
import { splitChanges } from '../src/changes.js'
import { patchFor, verify } from '../src/project.js'
import { launch } from '../src/render.js'

const folder = new URL('../examples/pace/', import.meta.url)
const read = file => readFile(new URL(file, folder), 'utf8')
const page = 'Home.css'
const current = await read(page)
const base = new Map([[page, { before: current }]])
const sources = await Promise.all([page, 'versions/track.css', 'versions/club.css', 'versions/trail.css'].map(read))
const rules = sources.map(css => postcss.parse(css, { from: undefined }).nodes)
const looks = [
  ['.weekly', 'Weekly distance', 'Midnight', 'Lilac', 'Tangerine', 'Evergreen'],
  ['.workout', 'Workout card', 'Sunset', 'Blue hour', 'Monochrome', 'Violet dusk'],
  ['.start-run', 'Start run button', 'Lime pill', 'Coral', 'Outline', 'Lavender'],
]

const viewport = { width: 390, height: 844 }
const scale = 2
const browser = await launch()
try {
  const tab = await browser.newPage({ viewport, javaScriptEnabled: false, deviceScaleFactor: scale })
  const failed = []
  tab.on('requestfailed', request => failed.push(request.url()))
  await tab.route(/^https?:/, route => route.abort())
  await tab.goto(new URL('index.html', folder).href)
  await tab.evaluate(() => document.fonts.ready)
  const capture = async () => 'data:image/png;base64,' + (await tab.screenshot()).toString('base64')
  const after = await capture()
  const targets = []
  for (const [selector, name, ...titles] of looks) {
    const { x, y, width, height } = await tab.locator(selector).boundingBox()
    const box = { x: x * scale, y: y * scale, w: width * scale, h: height * scale }
    const versions = []
    const [rule, ...alternatives] = rules.map(list => list.find(node => node.selector === selector))
    versions.push({ title: titles[0], css: rule.toString(), image: null })
    for (const [i, alternative] of alternatives.entries()) {
      // Always start with the same file. An earlier choice must never leak
      // into another element's preview, displayed source or patch.
      const css = alternative.toString()
      const next = current.replace(rule.toString(), css)
      const edits = splitChanges(page, current, next)
      if (edits.length !== 1 || edits[0].label.split(' · ')[0] !== selector) {
        throw new Error('Expected a single rule change for ' + selector)
      }
      const files = new Map([[page, next]])
      const patch = patchFor(base, files)
      await verify(base, files, patch)
      await tab.evaluate(text => {
        const style = document.querySelector('#version') ?? document.createElement('style')
        style.id = 'version'
        style.textContent = text
        document.querySelector('link[href="Home.css"], #version').replaceWith(style)
      }, next)
      versions.push({ title: titles[i + 1], css, patch, image: await capture() })
    }
    targets.push({ name, box, versions })
  }
  if (failed.length) throw new Error('Unavailable Pace assets: ' + failed.join(', '))
  await writeFile(new URL('versions.json', folder), JSON.stringify({
    name: 'Pace', page, revision: 'sample', source: current,
    width: viewport.width * scale, height: viewport.height * scale, after, targets,
  }))
} finally {
  await browser.close()
}
