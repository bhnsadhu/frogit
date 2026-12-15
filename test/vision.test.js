import test from 'node:test'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { analyze, compare } from '../src/vision.js'

function frame(rects = [], width = 128, height = 80) {
  const png = new PNG({ width, height })
  png.data.fill(255)
  for (const [left, top, w, h, shade = 0, alpha = 255] of rects) {
    for (let y = top; y < top + h; y++) {
      for (let x = left; x < left + w; x++) {
        const i = (y * width + x) * 4
        png.data.fill(shade, i, i + 3)
        png.data[i + 3] = alpha
      }
    }
  }
  return PNG.sync.write(png)
}

test('ties distant regions to the same edit and ignores changes unique to the omission', () => {
  const shared = [[0, 0, 10, 8], [120, 70, 8, 10]]
  const header = [40, 2, 20, 14]
  const proposed = frame([...shared, header])
  assert.deepEqual(analyze(frame(), proposed, [
    frame([header, [50, 45, 7, 4]]), frame(shared), proposed
  ], proposed), [
    { pixels: 160, boxes: [
      { x: 0, y: 0, w: 10, h: 8, pixels: 80 },
      { x: 120, y: 70, w: 8, h: 10, pixels: 80 }
    ] },
    { pixels: 280, boxes: [{ x: 40, y: 2, w: 20, h: 14, pixels: 280 }] },
    { pixels: 0, boxes: [] }
  ])
})

test('two edits can both contribute to the same visible pixels', () => {
  const after = frame([[10, 10, 2, 3]])
  const partial = frame([[10, 10, 2, 3, 100]])
  const expected = { pixels: 6, boxes: [{ x: 10, y: 10, w: 2, h: 3, pixels: 6 }] }
  assert.deepEqual(analyze(frame(), after, [partial, frame()], after), [expected, expected])
})

test('joins letters across spaces but separates distant labels and adjacent buttons', () => {
  const after = frame([
    [2, 5, 3, 11], [7, 5, 3, 11], [15, 5, 3, 11], [20, 5, 2, 2], [20, 9, 2, 7],
    [70, 5, 3, 11], [76, 5, 3, 11], [0, 30, 38, 25], [41, 30, 38, 25]
  ])
  assert.deepEqual(analyze(frame(), after, [frame()], after)[0].boxes, [
    { x: 2, y: 5, w: 20, h: 11, pixels: 117 },
    { x: 70, y: 5, w: 9, h: 11, pixels: 66 },
    { x: 0, y: 30, w: 38, h: 25, pixels: 950 },
    { x: 41, y: 30, w: 38, h: 25, pixels: 950 }
  ])
})

test('joins diagonals and never wraps a region across the edge of a scanline', () => {
  const after = frame([[127, 0, 1, 1], [0, 1, 1, 1], [1, 2, 1, 1]])
  assert.deepEqual(analyze(frame(), after, [frame()], after)[0].boxes, [
    { x: 127, y: 0, w: 1, h: 1, pixels: 1 },
    { x: 0, y: 1, w: 2, h: 2, pixels: 2 }
  ])
})

test('noise, RGB under transparent pixels and unstable content are excluded', () => {
  const before = frame([[5, 5, 4, 4, 100, 0]])
  const after = frame([[5, 5, 4, 4, 0, 0], [11, 5, 4, 4, 252], [20, 5, 6, 8]])
  const again = frame([[5, 5, 4, 4, 0, 0], [20, 5, 3, 8]])
  assert.deepEqual(analyze(before, after, [before], again), [
    { pixels: 24, boxes: [{ x: 20, y: 5, w: 3, h: 8, pixels: 24 }] }
  ])
  assert.deepEqual(compare(before, after, after, again), { pixels: 24, unexpected: 0, remaining: 0 })
})

test('reports omitted, unintended and partially applied changes separately', () => {
  const before = frame()
  const after = frame([[0, 0, 10, 10], [50, 0, 8, 8]])
  const again = frame([[0, 0, 10, 10]])
  const selected = frame([[0, 0, 6, 10], [6, 0, 2, 10, 120], [20, 0, 4, 4], [50, 0, 8, 8, 22]])
  assert.deepEqual(compare(before, after, selected, again), { pixels: 96, unexpected: 36, remaining: 40 })
  assert.deepEqual(compare(before, after, before, again), { pixels: 0, unexpected: 0, remaining: 100 })
  assert.deepEqual(compare(before, after, after, again), { pixels: 100, unexpected: 0, remaining: 0 })
})

test('prioritizes larger regions when capping noisy fragments and preserves total count', () => {
  const dots = Array.from({ length: 32 }, (_, i) => [8 * (i % 16), 8 * Math.floor(i / 16), 1, 1])
  const after = frame([...dots, [90, 40, 20, 20]])
  const [result] = analyze(frame(), after, [frame()], after)
  assert.equal(result.pixels, 432)
  assert.equal(result.boxes.length, 24)
  assert.deepEqual(result.boxes.at(-1), { x: 90, y: 40, w: 20, h: 20, pixels: 400 })
})

test('dimension mismatch fails instead of producing misaligned regions', () => {
  const capture = frame()
  const resized = frame([], 80, 128)
  assert.throws(() => analyze(capture, capture, [resized], capture), /same dimensions/)
  assert.throws(() => compare(capture, capture, capture, resized), /same dimensions/)
})
