import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { applyPatch, parsePatch } from 'diff'
import { hitTest } from '../public/selection.js'

test('the Learnathon demo exports only the selected CSS rules for all seven combinations', async () => {
  const fixture = file => readFile(new URL('../examples/learnathon/' + file, import.meta.url), 'utf8')
  const [before, after, json] = await Promise.all([
    fixture('learnathon.css'), fixture('edited.css'), fixture('preview.json'),
  ])
  const { model, previews } = JSON.parse(json)
  assert.equal(model.name, 'learnathon.bhanusadhu.com')
  assert.equal(model.revision, 'sample')
  assert.equal(model.page, 'index.html')
  assert.deepEqual([model.width, model.height, model.blocked], [1080, 680, 0])
  assert.deepEqual(model.changes.map(c => c.id), [0, 1, 2])
  assert.deepEqual(model.changes.map(c => c.label.split(' · ')[0]), ['.recap', '.highlight', '.browse'])
  const targets = [[859, 150], [482, 408], [285, 606]]
  for (const [id, [x, y]] of targets.entries()) {
    assert.equal(hitTest(model.changes, x, y).selected, id)
  }

  // Apply the expected color swaps directly to the original CSS, independently
  // of the code that splits edits and generates patches.
  const rules = [
    [/^\.recap\s*\{[^}]*\}/m, '#ff9286'],
    [/^\.highlight\s*\{[^}]*\}/m, '#f1f3f7'],
    [/^\.browse\s*\{[^}]*\}/m, '#acfa52'],
  ]
  assert.equal(Object.keys(previews).length, 7)
  for (let mask = 1; mask < 8; mask++) {
    const ids = [0, 1, 2].filter(id => mask & (1 << id))
    const result = previews[ids.join(',')]
    assert.ok(result, 'Missing Learnathon preview for ' + ids.join(','))
    let expected = before
    for (const id of ids) {
      const [rule, color] = rules[id]
      expected = expected.replace(rule, css => css.replace('#ff6208', color))
    }
    assert.deepEqual(parsePatch(result.patch).map(file => [file.oldFileName, file.newFileName]),
      [['a/learnathon.css', 'b/learnathon.css']])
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
