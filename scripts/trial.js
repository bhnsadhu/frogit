import assert from 'node:assert/strict'
import { applyPatch } from 'diff'
import { hitTest } from '../public/selection.js'
import { launch } from '../src/render.js'
import { review } from '../src/review.js'
import { cases, viewport } from './fixtures/cases.js'
import { sites } from './fixtures/sites.js'

function edit(css, replacements) {
  for (const [from, to] of replacements) {
    assert.equal(css.split(from).length, 2, 'Expected one occurrence of ' + from)
    css = css.replace(from, to)
  }
  return css
}

const browser = await launch()
try {
  console.log('Chromium', browser.version(), process.platform, viewport.width + '×' + viewport.height)
  let direct = 0
  for (const { id, point, keep, exclude, choose } of cases) {
    const { html, css: before } = sites[id.split('-')[1]]
    const expected = edit(before, keep)
    const after = edit(expected, exclude)
    const { model, preview } = await review(browser, {
      name: id, revision: 'fixture', page: 'index.html', skipped: 0,
      edits: new Map([['style.css', { before, after }]]),
      asset: file => file === 'index.html' ? html : null,
    }, viewport)
    assert.equal(model.blocked, 0, id)
    const { selected, choices } = hitTest(model.changes, ...point)
    let pick = selected
    if (choose) {
      assert.equal(selected, null, id + ' should ask which rule to keep')
      assert.ok(choices.length > 1, id + ' should have overlapping edits')
      pick = choices.find(i => model.changes[i].label.split(' · ')[0] === choose)
    } else {
      direct++
    }
    assert.ok(Number.isInteger(pick), id + ' missed the intended edit at ' + point)
    const { patch } = await preview([pick])
    assert.equal(applyPatch(before, patch), expected, id + ' patch changed unexpected CSS')
    console.log(id, choose ? 'chooser' : 'direct', model.changes[pick].label)
  }
  console.log(cases.length + ' exact patches, ' + direct + ' direct hits, ' + (cases.length - direct) + ' via chooser')
} finally {
  await browser.close()
}
