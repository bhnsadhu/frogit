import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { applyPatch } from 'diff'
import { hitTest } from '../public/selection.js'
import { compose, splitChanges } from '../src/changes.js'
import { example } from '../src/demo.js'

test('the example exposes only its page and one edited stylesheet', async () => {
  const source = await example()
  assert.equal(source.name, 'Record shop')
  assert.equal(source.revision, 'sample')
  assert.equal(source.page, 'index.html')
  assert.equal(source.skipped, 0)
  assert.deepEqual([...source.edits.keys()], ['shop.css'])
  assert.match((await source.asset(source.page)).toString(), /href=["']shop\.css["']/)
  for (const path of ['shop.css', 'edited.css', '../index.html', 'package.json']) {
    assert.equal(await source.asset(path), null)
  }
})

test('each sample target is independently clickable and every patch applies just the chosen CSS', async () => {
  const { model, previews } = JSON.parse(await readFile(new URL('../public/sample.json', import.meta.url), 'utf8'))
  const source = await example()
  const { before, after } = source.edits.get('shop.css')
  const changes = splitChanges('shop.css', before, after)
  assert.equal(changes.length, 3)
  assert.deepEqual([model.width, model.height, model.blocked], [1080, 680, 0])
  assert.deepEqual(model.changes.map(c => c.label), changes.map(c => c.label))
  assert.deepEqual(model.changes.map(c => c.label.split(' ')[0]), ['.bag', '.title', '.buy'])
  for (const { id, boxes } of model.changes) {
    assert.ok(boxes.some(({ x, y, w, h }) => hitTest(model.changes, x + w / 2, y + h / 2).selected === id))
  }
  assert.equal(Object.keys(previews).length, 7)
  for (let mask = 1; mask <= 7; mask++) {
    const ids = model.changes.map(c => c.id).filter(id => mask & (1 << id))
    const result = previews[ids.join(',')]
    assert.match(result.patch, /^diff --git a\/shop\.css b\/shop\.css\n/)
    assert.equal(applyPatch(before, result.patch), compose(before, ids.map(id => changes[id])))
    assert.ok(result.pixels > 0)
    assert.equal(result.unexpected, 0)
    if (ids.length === 3) {
      assert.equal(result.image, null)
      assert.equal(result.remaining, 0)
      assert.equal(applyPatch(before, result.patch), after)
    } else {
      assert.match(result.image, /^data:image\/png;base64,/)
      assert.ok(result.remaining > 0)
    }
  }
})
