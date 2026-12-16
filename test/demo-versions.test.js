import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PNG } from 'pngjs'

test('each Learnathon history preview changes only the chosen element', async () => {
  const file = new URL('../examples/learnathon/versions.json', import.meta.url)
  const { width, height, after, targets } = JSON.parse(await readFile(file, 'utf8'))
  assert.deepEqual([width, height], [1080, 680])
  assert.deepEqual(targets.map(t => t.name), ['Recap ticket', 'Headline', 'Browse button'])
  const decode = url => {
    assert.ok(url.startsWith('data:image/png;base64,'))
    const png = PNG.sync.read(Buffer.from(url.split(',')[1], 'base64'))
    assert.deepEqual([png.width, png.height], [width, height])
    return png.data
  }
  const current = decode(after)
  const contains = ({ x, y, w, h }, px, py, pad = 0) =>
    px >= x - pad && px < x + w + pad && py >= y - pad && py < y + h + pad
  for (const target of targets) {
    const { versions, box, name } = target
    assert.equal(versions.length, 4)
    assert.equal(versions[0].image, null)
    assert.equal(new Set(versions.map(v => v.title)).size, 4)
    assert.equal(new Set(versions.map(v => v.image)).size, 4)
    for (const { title, image } of versions.slice(1)) {
      const data = decode(image)
      let changed = 0
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] !== 255) assert.fail('Transparent pixel in ' + title)
        if (data.readUInt32LE(i) === current.readUInt32LE(i)) continue
        const x = (i / 4) % width, y = Math.floor(i / 4 / width)
        // Leave room for a wider typeface, rotation or a new shadow.
        if (!contains(box, x, y, 60) || targets.some(t => t !== target && contains(t.box, x, y))) {
          assert.fail(title + ' affected another region at ' + x + ', ' + y)
        }
        if (contains(box, x, y)) changed++
      }
      assert.ok(changed > 1000, name + ' should be visibly different in ' + title)
    }
  }
})
