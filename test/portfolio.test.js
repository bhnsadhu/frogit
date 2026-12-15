import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { applyPatch, parsePatch } from 'diff'
import { hitTest } from '../public/selection.js'

test('the portfolio demo exports only the selected CSS rules for all seven combinations', async () => {
  const fixture = file => readFile(new URL('../examples/portfolio/' + file, import.meta.url), 'utf8')
  const [before, after, json] = await Promise.all([
    fixture('portfolio.css'), fixture('edited.css'), fixture('preview.json'),
  ])
  const { model, previews } = JSON.parse(json)
  assert.equal(model.name, 'bhanusadhu.com')
  assert.equal(model.revision, 'sample')
  assert.equal(model.page, 'index.html')
  assert.deepEqual([model.width, model.height, model.blocked], [1080, 680, 0])
  assert.deepEqual(model.changes.map(c => c.id), [0, 1, 2])
  const targets = [
    [[963, 40]],
    [[426, 297]],
    [[152, 584], [430, 584], [686, 584], [950, 584]],
  ]
  for (const [id, points] of targets.entries()) {
    for (const [x, y] of points) assert.equal(hitTest(model.changes, x, y).selected, id)
  }

  // Derive the expected file directly from the two stylesheets, independently
  // of the code that splits edits and generates patches.
  const rules = [
    /^\.nav__resume\s*\{[^}]*\}/m,
    /^\[data-card="scentlens"\]\s*\{[^}]*\}/m,
    /^\.band__value\s*\{[^}]*\}/m,
  ]
  assert.equal(Object.keys(previews).length, 7)
  for (let mask = 1; mask < 8; mask++) {
    const ids = [0, 1, 2].filter(id => mask & (1 << id))
    const result = previews[ids.join(',')]
    assert.ok(result, 'Missing portfolio preview for ' + ids.join(','))
    let expected = before
    for (const id of ids) expected = expected.replace(rules[id], after.match(rules[id])[0])
    assert.deepEqual(parsePatch(result.patch).map(file => [file.oldFileName, file.newFileName]),
      [['a/portfolio.css', 'b/portfolio.css']])
    assert.equal(applyPatch(before, result.patch), expected)
    assert.ok(result.pixels > 0)
    assert.equal(result.unexpected, 0)
    if (ids.length === 3) {
      assert.equal(expected, after)
      assert.equal(result.remaining, 0)
      assert.equal(result.image, null)
    } else {
      assert.ok(result.remaining > 0)
      assert.match(result.image, /^data:image\/png;base64,/)
    }
  }
})
