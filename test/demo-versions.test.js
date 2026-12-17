import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { applyPatch, parsePatch } from 'diff'
import { PNG } from 'pngjs'

test('each Pace preview and patch changes only the chosen home screen element', async () => {
  const folder = new URL('../examples/pace/', import.meta.url)
  const source = await readFile(new URL('Home.css', folder), 'utf8')
  const sample = JSON.parse(await readFile(new URL('versions.json', folder), 'utf8'))
  const { width, height, after, targets } = sample
  assert.deepEqual([sample.revision, sample.name, sample.page], ['sample', 'Pace', 'Home.css'])
  assert.equal(targets.map(t => t.versions[0].css).join('\n\n') + '\n', source)
  assert.deepEqual([width, height], [780, 1688])
  assert.deepEqual(targets.map(t => t.name), ['Weekly distance', 'Workout card', 'Start run button'])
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
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.w <= width && box.y + box.h <= height)
    assert.equal(versions.length, 4)
    assert.equal(versions[0].image, null)
    assert.ok(source.includes(versions[0].css))
    assert.equal(new Set(versions.map(v => v.title)).size, 4)
    assert.equal(new Set(versions.map(v => v.image)).size, 4)
    assert.equal(new Set(versions.map(v => v.css)).size, 4)
    for (const { title, image, patch, css } of versions.slice(1)) {
      assert.deepEqual(parsePatch(patch).map(file => [file.oldFileName, file.newFileName]),
        [['a/Home.css', 'b/Home.css']])
      assert.equal(applyPatch(source, patch), source.replace(versions[0].css, () => css))
      const data = decode(image)
      let changed = 0
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] !== 255) assert.fail('Transparent pixel in ' + title)
        if (data.readUInt32LE(i) === current.readUInt32LE(i)) continue
        const x = (i / 4) % width, y = Math.floor(i / 4 / width)
        // Allow a shadow around the chosen element, but no changes to its siblings.
        if (!contains(box, x, y, 60) || targets.some(t => t !== target && contains(t.box, x, y))) {
          assert.fail(title + ' affected another region at ' + x + ', ' + y)
        }
        if (contains(box, x, y)) changed++
      }
      assert.ok(changed > 1000, name + ' should be visibly different in ' + title)
    }
  }
})
