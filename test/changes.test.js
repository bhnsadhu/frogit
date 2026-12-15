import assert from 'node:assert/strict'
import test from 'node:test'
import { compose, splitChanges } from '../src/changes.js'

function split(file, before, after) {
  const changes = splitChanges(file, before, after)
  assert.equal(compose(before, []), before)
  assert.equal(compose(before, changes), after)
  for (const change of changes) {
    assert.ok(change.label)
    assert.ok(change.start <= change.end && change.start >= 0 && change.end <= before.length)
    assert.notEqual(compose(before, [change]), before)
  }
  return changes
}

test('minified adjacent CSS rules stay independent while declarations in each rule travel together', () => {
  const hero = '.hero{color:red}'
  const button = 'button{background:blue;color:white}'
  const newHero = '.hero{color:green}'
  const newButton = 'button{background:black;color:gold;border-radius:8px}'
  const before = hero + button
  const changes = split('demo.css', before, newHero + newButton)
  assert.equal(changes.length, 2)
  assert.equal(changes[0].label, '.hero · color')
  assert.match(changes[1].label, /button.*background.*color.*border-radius/)
  assert.equal(compose(before, [changes[0]]), newHero + button)
  assert.equal(compose(before, [changes[1]]), hero + newButton)
  assert.equal(compose(before, changes.toReversed()), newHero + newButton)
})

test('preserves a BOM, CRLF, non-BMP offsets, comments and nested media containers', () => {
  const before = '\ufeff/* 🌇 */\r\n@media (width < 800px) {\r\n  .a { color: red }\r\n  .b { color: blue }\r\n}\r\n'
  const changes = split('theme.CSS', before, before.replace('red', 'green').replace('blue', 'black'))
  assert.equal(changes.length, 2)
  assert.equal(changes[0].start, before.indexOf('.a'))
  assert.equal(compose(before, [changes[1]]), before.replace('blue', 'black'))
})

test('separate adjacent rule insertions and deletions, including leading and trailing boundaries', () => {
  for (const [prefix, suffix] of [['', '.b{}\n'], ['.a{}\n', '.b{}'], ['.a{}\n', ''], ['', '']]) {
    const before = prefix + suffix
    const after = prefix + '.x{}\n.y{}\n' + suffix
    const additions = split('x.css', before, after)
    const removals = split('x.css', after, before)
    assert.equal(additions.length, 2)
    assert.equal(removals.length, 2)
    assert.equal(compose(before, [additions[1]]), prefix + '.y{}\n' + suffix)
    assert.equal(compose(after, [removals[0]]), prefix + '.y{}\n' + suffix)
  }
})

test('nested selectors and insertions next to existing line breaks stay independent', () => {
  const before = '.card{& a{color:red}& b{color:blue}}\n.footer{}'
  const after = before.replace('red', 'gold').replace('blue', 'gray').replace('\n', '.x{}.y{}\n')
  const changes = split('card.css', before, after)
  assert.equal(changes.length, 4)
  assert.equal(compose(before, [changes[1], changes[2]]), before.replace('blue', 'gray').replace('\n', '.x{}\n'))
})

test('stylesheets within HTML, inline styles, class names and text stay independently selectable', () => {
  const before = '<style>.a{color:red}.b{color:blue}</style><main class="box"><p style="height:2px">Text</p><p>Old</p></main>'
  const after = before.replace('red', 'black').replace('blue', 'white').replace('box', 'wrap')
    .replace('height:2px', 'height:4px;color:gray').replace('Old', 'New')
  const changes = split('index.html', before, after)
  assert.equal(changes.length, 5)
  assert.equal(compose(before, [changes[1]]), before.replace('blue', 'white'))
  assert.equal(compose(before, [changes[2]]), before.replace('box', 'wrap'))
  assert.equal(compose(before, [changes[3]]), before.replace('height:2px', 'height:4px;color:gray'))
  assert.equal(compose(before, [changes[4]]), before.replace('Old', 'New'))
})

test('inserting the first of several similar HTML siblings leaves later ones untouched', () => {
  const before = '<ul><li>a</li><li>b</li></ul>'
  const after = before.replace('<ul>', '<ul><li>new</li>')
  const [insertion, extra] = split('list.htm', before, after)
  assert.equal(extra, undefined)
  assert.equal(insertion.start, insertion.end)
  assert.equal(insertion.after, '<li>new</li>')
})

test('HTML preserves quoted > characters, scripts, comments and void elements', () => {
  const before = '<!-- <img> --><script>console.log("<p>")</script><img title="a>b"><input value="2">'
  const changes = split('list.html', before, before.replace('a>b', 'a<b').replace('2', '4'))
  assert.equal(changes.length, 2)
  assert.equal(compose(before, [changes[1]]), before.replace('2', '4'))
})

test('JSX elements split where balanced, otherwise edits stay lossless', () => {
  const before = 'const view = <><A className="red" /><B className="blue" /></>'
  const changes = split('App.jsx', before, before.replace('red', 'green').replace('blue', 'black'))
  assert.equal(changes.length, 2)
  assert.equal(compose(before, [changes[1]]), before.replace('blue', 'black'))
  split('index.tsx', 'const item = <T>(v: T) => v\n', 'const item = <T>(v: T) => f(v)\n')
  split('x.css', 'body { color: red }', 'body { color:')
  split('x.html', '<ul>\n<li>item', '<ul>\n<li>new item')
  split('a.ts', 'a\nb\nc\nd\n', 'x\nb\ny\nz')
  split('a.ts', 'a\n'.repeat(600), 'b\n'.repeat(601))
  assert.deepEqual(split('same.css', 'a{}', 'a{}'), [])
})

test('invalid or overlapping edits are rejected before composition', () => {
  const change = { start: 0, end: 1, after: 'x' }
  assert.throws(() => compose('abc', [change, change]), RangeError)
  assert.throws(() => compose('abc', [{ ...change, end: 10 }]), RangeError)
})
