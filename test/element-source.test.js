import assert from 'node:assert/strict'
import test from 'node:test'
import { restoreElement } from '../src/element-source.js'

const page = 'shop/index.html'
const css = 'shop/store.css'
const key = { tag: 'button', id: '', classes: ['buy'], index: 0 }
const restore = (current, previous, options = {}) =>
  restoreElement({ current, previous, page, key, selectors: ['.buy'], ...options })

test('restores a stable ID across reordered siblings without reviving old attributes or files', () => {
  const html = '<!doctype html>\r\n<!-- 🛍 -->\r\n<button>Other</button>' +
    '<button id="pay" class="buy" title="x > y" onclick="safe()" style="color:red">New</button>'
  const prior = '<button id="pay" onclick="old()" style="color:blue">Pay &amp; go</button><button>Old</button>'
  const current = new Map([[page, html], [css, '.buy{color:red}.other{color:gold}'], ['new.css', '.buy{}']])
  const previous = new Map([[page, prior], [css, '.buy{color:blue}.other{color:blue}'], ['old.css', '']])
  const result = restore(current, previous, { key: { ...key, tag: 'BUTTON', id: 'pay', index: 1 } })
  assert.notEqual(current, result)
  assert.deepEqual([...result.keys()], [...current.keys()])
  assert.equal(result.get(page), html.replace('color:red', 'color:blue').replace('New', 'Pay &amp; go'))
  assert.equal(result.get(css), '.buy{color:blue}.other{color:gold}')
  assert.equal(result.get('new.css'), '.buy{}')
  assert.equal(current.get(page), html)
  assert.equal(previous.get(page), prior)
})

test('class match adds or removes only the inline style when the element has children', () => {
  const a = '<button class="buy extra" data-token="style=abc"><span>New</span></button><button>OK</button>'
  const b = '<button>OK</button><button class="buy" style=display:flex>Old</button>'
  const left = new Map([[page, a]]), right = new Map([[page, b]])
  assert.equal(restore(left, right).get(page), a.replace('><span>', ' style=display:flex><span>'))
  const removed = restore(right, left, { key: { ...key, index: 1 } })
  assert.equal(removed.get(page), b.replace(' style=display:flex', ''))
})

test('sole tag can recover text without matching comments or tags inside a script', () => {
  const html = '<!--<button>--><script>const s = "<button>"</script><button disabled>Buy</button>'
  const old = '<button class="different">Save</button>'
  const result = restore(new Map([[page, html]]), new Map([[page, old]]), { key: { ...key, classes: [] } })
  assert.equal(result.get(page), html.replace('Buy', 'Save'))
})

test('the current index alone cannot identify repeated elements or resolve conflicting identities', () => {
  for (const [now, old, identity] of [
    ['<button class=buy>A</button><button class=buy>B</button>', '<button class=buy>C</button>', key],
    ['<button class=buy>A</button>', '<button class=buy>B</button><button class=buy>C</button>', key],
    ['<button class="buy featured">A</button>', '<button class=buy>B</button><button class=featured>C</button>',
      { ...key, classes: ['buy', 'featured'] }],
    ['<button id=x>A</button>', '<button id=y>B</button>', { ...key, id: 'x' }],
    ['<button id=x>A</button>', '<button id=x>B</button><i id=x></i>', { ...key, id: 'x' }],
    ['<button class=buy>A</button>', '<button class=buy>B</button>', { ...key, index: 1 }],
  ]) {
    const result = restore(new Map([[page, now]]), new Map([[page, old]]), { key: identity })
    assert.equal(result.get(page), now)
  }
})

test('splits shared rules without altering other selectors, nested commas or surrounding code', () => {
  const now = '\ufeff/* 🌲 */\r\n.buy, :is(.x, .y), [data-tag="a,b"] { color:red; }\r\n.other{}'
  const old = '.buy, .other { background:gold; color:blue!important; }'
  const result = restore(new Map([[css, now]]), new Map([[css, old]]))
  assert.equal(result.get(css), now.replace('.buy, ', '.buy { background:gold; color:blue!important; }\r\n'))
})

test('pairs exact selectors per file and media condition, including embedded styles', () => {
  const html = '<style>.buy{display:block}button.buy{color:blue}</style><button class=buy>OK</button>'
  const rules = '.buy{margin:2px;/* keep */color:red}button{font:inherit}' +
    '@media screen{.buy{padding:1px}}@media print{.buy{padding:0}}'
  const old = '.buy{margin:1px}button{font:bold 12px Arial}@media screen{.buy{padding:5px}}'
  const current = new Map([[page, html], [css, rules]])
  const previous = new Map([[page, html.replace('block', 'flex').replace('blue', 'gold')], [css, old]])
  const result = restore(current, previous, { selectors: ['.buy', 'button.buy', 'button'] })
  assert.equal(result.get(page), previous.get(page))
  assert.equal(result.get(css), '.buy{margin:1px/* keep */}button{font:bold 12px Arial}' +
    '@media screen{.buy{padding:5px}}@media print{.buy{padding:0}}')
})

test('missing, malformed, duplicate or nested rules and page roots are left intact', () => {
  for (const [now, old] of [
    ['.buy{}', '.buyer{color:green}'],
    ['.buy{color:red}.buy{display:flex}', '.buy{color:blue}'],
    ['.buy{color:red}', '.buy{color:blue}.buy{display:block}'],
    ['.buy{color:red}', '.buy{color:blue'],
    ['.buy{color:red;& .icon{color:gold}}', '.buy{color:blue}'],
    ['@keyframes flip{.buy{color:red}}', '@keyframes flip{.buy{color:blue}}'],
  ]) assert.equal(restore(new Map([[css, now]]), new Map([[css, old]])).get(css), now)
  for (const tag of ['html', 'body', 'root']) {
    const result = restore(new Map([[css, '.buy{}']]), new Map([[css, '.buy{color:red}']]), { key: { ...key, tag } })
    assert.equal(result.get(css), '.buy{}')
  }
})

test('respects optional end tags and unquoted attribute boundaries and skips duplicate styles', () => {
  const cases = [
    ['li', '<ul><li>New<li class=buy>Pay</ul>', '<ul><li class=buy>Buy<li>Other</ul>',
      '<ul><li>New<li class=buy>Buy</ul>', 1],
    ['img', '<img class=buy src=foo/>', '<img class=buy src=bar style=width:1em>',
      '<img class=buy src=foo/ style=width:1em>', 0],
    ['input', '<input class=buy style="color:red" style="color:blue">', '<input class=buy>',
      '<input class=buy style="color:red" style="color:blue">', 0],
  ]
  for (const [tag, now, old, expected, index] of cases) {
    const result = restore(new Map([[page, now]]), new Map([[page, old]]), { key: { ...key, tag, index } })
    assert.equal(result.get(page), expected)
  }
})
