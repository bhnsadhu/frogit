import { readFile, writeFile } from 'node:fs/promises'
import postcss from 'postcss'
import { splitChanges } from '../src/changes.js'
import { launch, renderer } from '../src/render.js'

const folder = new URL('../examples/learnathon/', import.meta.url)
const read = file => readFile(new URL(file, folder), 'utf8')
const viewport = { width: 1080, height: 680 }
const html = await read('index.html')
const current = await read('edited.css')
const original = await read('learnathon.css')
const arcade = await read('versions/arcade.css')
const varsity = await read('versions/varsity.css')
const looks = [
  ['.recap', 'Recap ticket', 'Coral ticket', 'Blue pass', 'Gold stub'],
  ['.highlight', 'Headline', 'Off-white', 'Neon outline', 'Varsity serif'],
  ['.browse', 'Browse button', 'Lime green', 'Sky blue pill', 'Cream and gold'],
]

// Each earlier look changes one rule against the same current page.
function restyle(selector, css) {
  const find = text => postcss.parse(text).nodes.find(node => node.selector === selector)
  const rule = find(current)
  const sheet = rule.root()
  const style = find(css)
  if (css === original) rule.replaceWith(style)
  else {
    for (const decl of style.nodes) {
      rule.walkDecls(decl.prop, previous => previous.remove())
      rule.append(decl.clone())
    }
  }
  const result = sheet.toString()
  const edits = splitChanges('learnathon.css', current, result)
  if (edits.length !== 1 || edits[0].label.split(' · ')[0] !== selector) {
    throw new Error('Expected a single rule change for ' + selector)
  }
  return result
}

const browser = await launch()
try {
  const page = await browser.newPage({ viewport, javaScriptEnabled: false })
  await page.setContent(html.replace('<link rel="stylesheet" href="learnathon.css">', '<style>' + current + '</style>'))
  const { draw, blocked } = renderer(browser, {
    page: 'index.html', asset: file => file === 'index.html' ? html : null,
  }, viewport)
  const capture = async css => {
    const png = await draw(new Map([['learnathon.css', css]]))
    return 'data:image/png;base64,' + png.toString('base64')
  }
  const after = await capture(current)
  const targets = []
  for (const [selector, name, title, first, second] of looks) {
    const { x, y, width: w, height: h } = await page.locator(selector).boundingBox()
    const versions = [{ title, image: null }]
    for (const [title, css] of [[first, arcade], [second, varsity], ['Original orange', original]]) {
      versions.push({ title, image: await capture(restyle(selector, css)) })
    }
    targets.push({ name, box: { x, y, w, h }, versions })
  }
  if (blocked.size) throw new Error('Unavailable Learnathon assets')
  await writeFile(new URL('versions.json', folder), JSON.stringify({
    name: 'learnathon.bhanusadhu.com', page: 'index.html', revision: 'sample',
    ...viewport, after, targets,
  }))
} finally {
  await browser.close()
}
