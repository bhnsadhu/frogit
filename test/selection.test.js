import test from 'node:test'
import assert from 'node:assert/strict'
import { hitTest } from '../public/selection.js'

test('overlapping movement and style changes require a choice', () => {
  const changes = [
    { id: 0, boxes: [{ x: 10, y: 20, w: 110, h: 80 }] },
    { id: 1, boxes: [{ x: 35, y: 26, w: 36, h: 24 }, { x: 140, y: 80, w: 24, h: 28 }] },
  ]
  assert.deepEqual(hitTest(changes, 40, 34), { choices: [0, 1], selected: null })
  assert.deepEqual(hitTest(changes, 10, 20), { choices: [0], selected: 0 })
  assert.deepEqual(hitTest(changes, 153, 95), { choices: [1], selected: 1 })
  assert.deepEqual(hitTest(changes, 120, 100), { choices: [], selected: null })
})
