import { readFile, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { hitTest } from '../public/selection.js'
import { launch } from '../src/render.js'
import { review } from '../src/review.js'

const folder = new URL('../examples/portfolio/', import.meta.url)

export async function portfolio() {
  const [html, before, after] = await Promise.all([
    readFile(new URL('index.html', folder)),
    readFile(new URL('portfolio.css', folder), 'utf8'),
    readFile(new URL('edited.css', folder), 'utf8'),
  ])
  const source = {
    name: 'bhanusadhu.com',
    revision: 'sample',
    page: 'index.html',
    skipped: 0,
    edits: new Map([['portfolio.css', { before, after }]]),
    asset: file => file === 'index.html' ? html : null,
  }
  const browser = await launch()
  try {
    const { model, preview } = await review(browser, source, { width: 1080, height: 680 })
    if (model.blocked) throw new Error('The portfolio example has unavailable assets.')
    // The viewer assigns human-readable names to these rules in source order.
    const selectors = ['.nav__resume', '[data-card="scentlens"]', '.band__value']
    if (model.changes.length !== selectors.length ||
        model.changes.some(({ label }, i) => label.split(' · ')[0] !== selectors[i])) {
      throw new Error('Expected the resume, ScentLens and stats edits in that order.')
    }
    for (const { id, label, boxes } of model.changes) {
      const clickable = boxes.some(({ x, y, w, h }) =>
        hitTest(model.changes, x + w / 2, y + h / 2).selected === id)
      if (!clickable) throw new Error('Cannot pick the portfolio edit ' + label)
    }
    const previews = {}
    for (const ids of [[0], [1], [2], [0, 1], [0, 2], [1, 2], [0, 1, 2]]) {
      const result = await preview(ids)
      if (!result.pixels || result.unexpected) throw new Error('Check portfolio preview ' + ids.join(','))
      if (ids.length === model.changes.length) result.image = null
      previews[ids.join(',')] = result
    }
    return { model, previews }
  } finally {
    await browser.close()
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await writeFile(new URL('preview.json', folder), JSON.stringify(await portfolio()))
}
