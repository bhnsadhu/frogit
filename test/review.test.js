import test from 'node:test'
import assert from 'node:assert/strict'
import { launch } from '../src/render.js'
import { review } from '../src/review.js'

test('clicking one of two nearby buttons gives a verified patch with only that rule', async t => {
  const browser = await launch()
  t.after(() => browser.close())
  const before = 'body{margin:0}button{width:120px;height:90px}.buy{background:red}.sell{background:blue}'
  const after = before.replace('red', 'gold').replace('blue', 'green')
  const assets = []
  const src = {
    page: 'index.html', name: 'store', edits: new Map([['shop.css', { before, after }]]),
    asset: file => {
      if (file === 'missing.png') return null
      assets.push(file)
      return '<link href="/shop.css" rel="stylesheet"><button class="buy">Buy</button><button class="sell">Sell</button>' +
        '<script>document.body.remove()</script><img src="missing.png"><img src="https://example.org/external.png">'
    },
  }
  const { model, preview } = await review(browser, src, { width: 640, height: 480 })
  assert.deepEqual(new Set(assets), new Set(['index.html']))
  assert(model.blocked >= 1)
  const hits = model.changes.filter(c => c.boxes.some(b => b.x <= 30 && b.y <= 30 && b.x+b.w > 30 && b.y+b.h > 30))
  assert.equal(hits.length, 1)
  const pick = await preview([hits[0].id])
  assert.match(pick.patch, /background:gold/)
  assert(!pick.patch.includes('green'))
  assert(pick.pixels > 1000 && pick.remaining > 1000)
  assert.equal(pick.unexpected, 0)
  assert.notEqual(pick.image, model.before)
  assert.notEqual(pick.image, model.after)
  await assert.rejects(preview([0,0]))
  const both = await preview([1,0])
  assert.equal(both.image, model.after)
  assert.equal(both.remaining, 0)
})
