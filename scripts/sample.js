import { writeFile } from 'node:fs/promises'
import { example } from '../src/demo.js'
import { launch } from '../src/render.js'
import { review } from '../src/review.js'

const source = await example()
const browser = await launch()
try {
  const { model, preview } = await review(browser, source, { width: 1080, height: 680 })
  if (model.changes.length !== 3) throw new Error('The record shop sample needs exactly three edits.')
  if (model.blocked || model.changes.some(change => !change.boxes.length)) {
    throw new Error('Check the sample for missing assets or invisible edits.')
  }
  const previews = {}
  for (const ids of [[0], [1], [2], [0, 1], [0, 2], [1, 2], [0, 1, 2]]) {
    const result = await preview(ids)
    if (ids.length === model.changes.length) result.image = null
    previews[ids.join(',')] = result
  }
  await writeFile(new URL('../public/sample.json', import.meta.url), JSON.stringify({ model, previews }))
} finally {
  await browser.close()
}
