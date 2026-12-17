import assert from 'node:assert/strict'
import test from 'node:test'
import { parse } from '@babel/parser'
import { moduleImports, moduleChange, previewModule } from '../src/css-modules.js'
import { launch } from '../src/render.js'

function reference(expression = 'styles.cta', path = '../ui/Foo.module.css', parameter = '') {
  const { program } = parse('import styles from "' + path + '"; function App(' + parameter + ') {' +
    'return <button className={' + expression + '}>Buy</button>}', { sourceType: 'module', plugins: ['jsx'] })
  const button = program.body[1].body.body[0].argument
  return moduleImports('src/pages/App.jsx', program)(button.openingElement.attributes[0])
}

test('CSS Modules resolve relative imports and recognize only the corresponding generated class', () => {
  const { file, name, pattern } = reference()
  assert.equal(file, 'src/ui/Foo.module.css')
  assert.equal(name, 'cta')
  const generated = new RegExp(pattern)
  for (const token of ['_cta_f0x3j_3', 'Foo-module__6f_k-P__cta', 'Foo_cta__4JaT2']) assert.match(token, generated)
  for (const token of ['cta', '_cta_other', '_ctas_f0x3j_3', 'Foo-module__6f_k-P__cta2',
    'Other_cta__4JaT2', 'Other-module__6f_k-P__cta', 'Foo_cta__4JaT2 extra']) assert.doesNotMatch(token, generated)
  const bracket = reference('styles["save-now"]', './index.module.css')
  assert.equal(bracket.file, 'src/pages/index.module.css')
  assert.match('index_save-now__F20EE', new RegExp(bracket.pattern))
  for (const expr of ['styles[name]', 'styles?.cta', 'styles.cta + extra', 'styles[".*"]', 'other.cta']) {
    assert.equal(reference(expr), undefined)
  }
  for (const path of ['/Foo.module.css', '@/Foo.module.css', '../../../Foo.module.css', './Foo.css']) {
    assert.equal(reference('styles.cta', path), undefined)
  }
  assert.equal(reference('styles.cta', './Foo.module.css', 'styles'), undefined)
})

test('a module restore edits one rule and preserves current comments, siblings and line endings', () => {
  const button = reference()
  const prefix = '\uFEFF/* sale */\r\n.other { color: pink }\r\n'
  const suffix = '\r\n.cta:hover { color: gold }\r\n'
  const current = prefix + '.cta { /* new */ color: green; padding: 8px; }' + suffix
  const previous = '.other {color:orange}.cta {color:blue !important}'
  const { source, patch } = moduleChange(current, previous, button)
  assert.equal(source, prefix + '.cta { /* new */ color:blue !important; }' + suffix)
  assert.match(patch.before, /padding: 8px/)
  assert.equal(patch.after, 'color:blue !important;')
  assert.equal(moduleChange(current, current.replace('pink', 'red'), button), null)
})

test('ambiguous, composed, nested or resource-dependent module rules cannot be replayed', () => {
  const current = '.cta { padding: 4px }'
  for (const invalid of [null, '.cta {', '.cta, .other { color: red }', '.cta {} .cta { color: blue }',
    '.cta { color: blue; &:hover { color: pink } }', '.cta { composes: other; padding: 10px }',
    '@media (width > 100px) { .cta { display: flex } }', '.cta { background: url(/asset.png) }',
    '.cta { background: image-set("foo.png" 1x) }', '.cta { @apply text-red; }']) {
    assert.equal(moduleChange(current, invalid, reference()), null, invalid)
    assert.equal(moduleChange(invalid, current, reference()), null, invalid)
  }
})

test('the browser swaps only a unique, current generated rule and clears removed declarations', async t => {
  const browser = await launch()
  t.after(() => browser.close())
  const tab = await browser.newPage({ javaScriptEnabled: false })
  const { patch } = moduleChange('.cta { color: #fff; padding: 0; font-weight: 700 }',
    '.cta { color: red }', reference())
  const setup = (file, extra = '') => tab.setContent('<!doctype html><style data-vite-dev-id="/tmp/' + file + '">' +
    'div { padding: 12px } ._cta_f0x3j_3 { font-weight:bold; padding:0px; color:white }</style>' +
    '<div class="_cta_f0x3j_3">Buy</div>' + extra)
  await setup('src/ui/Other.module.css')
  assert.equal(await tab.evaluate(previewModule, { n: 0, patch }), false)
  await setup(patch.file, '<p class="_cta_f0x3j_3" hidden>Other</p>')
  assert.equal(await tab.evaluate(previewModule, { n: 0, patch }), false)
  await setup(patch.file)
  assert.equal(await tab.evaluate(previewModule, { n: 0, patch: { ...patch, before: 'color: blue' } }), false)
  assert.equal(await tab.evaluate(previewModule, { n: 0, patch }), true)
  assert.deepEqual(await tab.locator('div').evaluate(node => {
    const { color, paddingLeft } = getComputedStyle(node)
    return [color, paddingLeft]
  }), ['rgb(255, 0, 0)', '12px'])
})
