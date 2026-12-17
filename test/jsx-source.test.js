import assert from 'node:assert/strict'
import test from 'node:test'
import { jsxCandidates, jsxChange, jsxElements, matchesModule } from '../src/jsx-source.js'

const scan = source => jsxElements('app/page.tsx', source)
const change = (now, old, index = 0) => jsxChange(now, scan(now)[index], old)

test('finds static TSX, Next links and native descendants without running the module', () => {
  const source = [
    '"use client"',
    'import Route from "next/link"',
    'throw new Error("must never evaluate")',
    'export const Nav = ({ active }: {active: boolean}) => <>',
    '  <Route href="/shop" aria-label="Shop" data-testid="nav" className={`px-4 bg-blue-600`}>',
    '    Shop &amp;',
    '    browse',
    '  </Route>',
    '  <Layout><button className={"rounded"} style={{ marginTop: -2, "--brand": "#fff" }}>{active ? 1 : 2}</button></Layout>',
    '  <Custom.Button /><Link href="/">Other</Link><style jsx>{styles}</style>',
    '</>',
  ].join('\r\n')
  const [link, button, extra] = scan(source)
  assert.deepEqual(link, {
    file: 'app/page.tsx', component: 'Nav', tag: 'a', start: source.indexOf('<Route'), line: 5,
    id: '', ariaLabel: 'Shop', testId: 'nav', text: 'Shop & browse', className: 'px-4 bg-blue-600', style: null,
  })
  assert.equal(button.tag, 'button')
  assert.equal(button.className, 'rounded')
  assert.deepEqual(button.style, { marginTop: -2, '--brand': '#fff' })
  assert.equal(button.text, null)
  assert.equal(extra, undefined)
})

test('only literal styles, classes and plain text move between matching components', () => {
  const now = 'const Logo = () => <button>🐸</button>\r\n' +
    'export function Buy() { return <button id="pay" className = "rounded" onClick={pay} style={{color:"blue"}}>Pay</button> }'
  const old = 'export function Buy() { return <><button id="other">Pay</button>' +
    '<button id="pay" style={{ color: "teal", padding: 10 }} className={`rounded-full px-4`} onClick={oldHandler}>Buy &amp; save</button></> }'
  const result = change(now, old, 1)
  assert.deepEqual(result.patch, {
    className: 'rounded-full px-4', style: { color: 'teal', padding: 10 }, text: 'Buy & save',
  })
  assert.equal(result.source, now.replace('"rounded"', '{`rounded-full px-4`}')
    .replace('{color:"blue"}', '{ color: "teal", padding: 10 }').replace('>Pay<', '>Buy &amp; save<'))
  assert.equal(change(now, old), null)
  assert.equal(change(now, old.replace('id="pay"', 'id="other"'), 1), null)
})

test('inserts and removes props while preserving refs, nested children and dynamic labels', () => {
  const now = 'const A = () => <button ref={ref}><Icon/>{label}</button>'
  const old = 'const A = () => <button className="p-2" style={{padding: 2}}>Old</button>'
  const styled = now.replace('<button', '<button className="p-2" style={{padding: 2}}')
  assert.deepEqual(change(now, old), { source: styled, patch: { className: 'p-2', style: { padding: 2 } } })
  assert.deepEqual(change(styled, now), { source: now, patch: { className: '', style: {} } })
  assert.deepEqual(change(styled, old), null)
  const noStyle = styled.replace(' style={{padding: 2}}', '')
  const noClass = styled.replace(' className="p-2"', '')
  assert.equal(change(noStyle, noClass).source, noClass)
  assert.equal(change(noClass, noStyle).source, noStyle)
})

test('matches stable identifiers and conflicting or repeated labels conservatively across reorders', () => {
  const now = '<><a href="/a" className="new">A</a><a href="/b" className="other">B</a></>'
  const old = '<><a href="/b" className="new">B</a><a href="/a" className="old">A</a></>'
  assert.equal(change(now, old).source, now.replace('"new"', '"old"'))
  assert.equal(change(now, old.replace('>B<', '>A<').replace('old">A', 'old">B')), null)
  const items = '<><button data-testid="yes">Yes</button><button>No</button></>'
  const older = '<><button>No</button><button data-testid="yes">OK</button></>'
  assert.deepEqual(change(items, older).patch, { text: 'OK' })
  assert.equal(change(items, older.replace('>No', ' data-testid="yes">No')), null)
  const ambiguous = '<><button>Yes</button><button>Yes</button></>'
  assert.equal(change(ambiguous, ambiguous.replace('>Yes', ' className="old">Yes')), null)
  assert.equal(change('<button>Yes</button>', '<><button>No</button><button {...props}/></>'), null)
})

test('syntax errors, spreads, duplicate props and expressions cannot inject source into a restore', () => {
  const now = '<button className="p-8">Buy</button>'
  for (const attr of [
    'className={getClass()}', 'className={`bg-${color}`}', 'className="text-xl" {...props}',
    'className="x" className="y"', 'className={/* retain */ "x"}', 'style={{ color: fn() }}',
    'style={{ get color() { return read() } }}', 'style={{ color }}', 'style={{ ...styles }}',
    'style={{ [evil()]: 42 }}', 'style={{ __proto__: 1 }}', 'dangerouslySetInnerHTML={html}',
    'style={{ padding: Infinity }}', 'style={{ @decorate() color: "red" }}',
    'id={id}', 'className={x => x}', 'children={content}',
  ]) {
    const source = '<button ' + attr + '>Old</button>'
    assert.deepEqual(scan(source), [], attr)
    assert.equal(change(now, source), null, attr)
    assert.equal(change(source, now), null, attr)
  }
  assert.deepEqual(scan('const Broken = () => <button>'), [])
  assert.equal(change(now, '<button className="p-8">{old()}</button>'), null)
  assert.equal(change(now, '<button className="p-8">{/* keep */}Old</button>'), null)
  assert.equal(change(now, '<input className="p-8"/>'), null)
  assert.equal(change(now, undefined), null)
})

test('JSX supports string expressions and skips styling changes when only the implementation differs', () => {
  const now = 'export default () => <b className="p-4">{`Today`}</b>'
  const old = 'export default () => <b className={"p-4"}>{"Early "}&lt;bird&gt;</b>'
  const element = jsxElements('src/App.jsx', now)[0]
  assert.deepEqual(jsxChange(now, element, old), {
    source: now.replace('{`Today`}', '{"Early "}&lt;bird&gt;'), patch: { text: 'Early <bird>' },
  })
  assert.equal(jsxChange(now, element, now.replace('{`Today`}', 'Today')), null)
})

test('typed Next links and adjacent attributes stay valid when adding and dropping className', () => {
  const link = 'import Link from "next/link"; const Page = () => <Link<"/home"> href="/home">Home</Link>'
  const styled = link.replace(' href', ' className="p-2" href')
  assert.equal(change(link, styled).source, styled)
  const plain = '<button id="pay" onClick={pay}>Pay</button>'
  const adjacent = plain.replace(' id', ' className="p-2"id')
  assert.equal(change(adjacent, plain).source, plain)
  assert.equal(change(plain, '<><button id="pay" className={expr}>OK</button><button id="pay">Old</button></>'), null)
  assert.equal(change(link, styled.replace('href="/home"', 'href="/lost"').replace('Home', 'Lost')), null)
})

const dynamic = (now, old, renderedClass) => jsxChange(now, { ...scan(now)[0], renderedClass }, old)

test('nested and adjacent template alternatives restore only active class literals', () => {
  const now = '<button onClick={go} className={`tile ${held ? "red" : score >= 70 ? "green" : "gray"}${open ? " active" : ""}`.trim()}>Today</button>'
  const old = '<button onClick={oldGo} className={`card ${held ? "pink" : score >= 70 ? "lime" : "white"}${open ? " shown" : ""}`.trim()}>Earlier</button>'
  const [button] = jsxCandidates('app/page.tsx', now)
  assert.equal(button.editable, true)
  assert.deepEqual(button.classOptions, ['tile red active', 'tile red', 'tile green active',
    'tile green', 'tile gray active', 'tile gray'])
  assert.deepEqual(dynamic(now, old, 'tile  green '), {
    source: now.replace('tile', 'card').replace('green', 'lime'), patch: { className: 'card lime' },
  })
  assert.deepEqual(dynamic(now, old, 'tile gray active'), {
    source: now.replace('tile', 'card').replace('gray', 'white').replace('active', 'shown'),
    patch: { className: 'card white shown' },
  })
  assert.equal(dynamic(now, now.replace('red', 'blue'), 'tile green active'), null)
  assert.equal(dynamic(now, old.replace('70', '80'), 'tile green'), null)
})

test('literal class helpers and filtered arrays keep predicates and inactive arguments unchanged', () => {
  for (const expr of [
    'cn("btn", ready && "open", danger ? "danger" : "safe")',
    'clsx("btn", ready && "open", danger ? "danger" : "safe")',
    '["btn", ready && "open", danger ? "danger" : "safe"].filter(Boolean).join(" ")',
  ]) {
    const now = '<button className={' + expr + '} style={{margin:1}}>Go</button>'
    const expected = now.replace('btn', 'pill').replace('"safe"', '"calm"')
    const old = expected.replace('open', 'shown').replace('"danger"', '"warn"').replace('margin:1', 'margin:5')
    assert.deepEqual(dynamic(now, old, 'btn safe'), { source: expected, patch: { className: 'pill calm' } })
    assert.equal(dynamic(now, old.replace('ready', 'read()'), 'btn safe'), null)
  }
})

test('ambiguous, unknown or excessive class alternatives fail closed', () => {
  const now = '<span className={selected ? "one" : "two"}>Label</span>'
  const old = now.replace('one', 'before').replace('two', 'other')
  assert.deepEqual(dynamic(now, old, 'one'), {
    source: now.replace('one', 'before'), patch: { className: 'before' },
  })
  assert.equal(dynamic(now, old, 'missing'), null)
  assert.equal(dynamic(now, old, undefined), null)
  assert.equal(dynamic(now.replace('two', ' one '), old, 'one'), null)
  assert.equal(dynamic(now, old.replace('"before"', 'run()'), 'one'), null)
  assert.equal(dynamic(now, '<span className="old">Old</span>', 'one'), null)
  assert.equal(change('<span className="old">Old</span>', now), null)
  for (const expr of [
    'clsx("base", external)', 'cn("base", ...other)', 'custom("base")',
    'clsx(' + Array.from({ length: 6 }, (_, i) => 'flag' + i + ' && "x' + i + '"').join(',') + ')',
  ]) {
    const [item] = jsxCandidates('src/App.jsx', '<button className={' + expr + '}>OK</button>')
    assert.equal(item.editable, false, expr)
    assert.equal(item.classOptions, undefined)
  }
})

test('CSS module identity must survive the historical JSX match and cannot turn into a literal edit', () => {
  const now = 'import s from "./panel.module.css"; export const Buy = () => <><div className={s.header}/><div className={s.box}/></>'
  const [header, box] = scan(now)
  assert.equal(box.cssModule.file, 'app/panel.module.css')
  assert.equal(box.cssModule.name, 'box')
  assert.equal(matchesModule(now, box, now), true)
  assert.equal(matchesModule(now, box, now.replace('s.box', 's["box"]')), true)
  assert.equal(matchesModule(now, box, now.replace('panel.module', 'other.module')), false)
  assert.equal(matchesModule(now, header, now.replace('s.header', 's.old')), false)
  assert.equal(matchesModule(now, header, null), false)
  const literal = now.replace('{s.header}', '"banner"')
  assert.equal(change(now, literal), null)
  assert.equal(change(literal, now), null)
})
