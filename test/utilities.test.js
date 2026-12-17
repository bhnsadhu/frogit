import assert from 'node:assert/strict'
import test from 'node:test'
import { launch } from '../src/render.js'
import { utilitySheet } from '../src/utilities.js'

test('historical Tailwind classes produce independent sheets without preflight', async () => {
  const sheet = await utilitySheet()
  const older = await sheet(['bg-blue-500', 'px-4', 'rounded-lg', 'hover:underline'])
  assert.match(older, /background-color: var\(--color-blue-500, oklch\(/)
  assert.match(older, /padding-inline:/)
  assert.match(older, /border-radius:/)
  assert.match(older, /:hover/)
  assert.doesNotMatch(older, /:root|:host|body|box-sizing/)
  const newer = await sheet(['text-[#246]', 'w-[10.25rem]'])
  assert.match(newer, /color: #246/)
  assert.match(newer, /width: 10\.25rem/)
  assert.doesNotMatch(newer, /blue-500|padding-inline|border-radius|underline/)
  assert.equal(await sheet([]), '')
  assert.equal(await sheet(['not-a-utility']), '')
})

test('only project theme variables are imported and unsafe candidates are ignored', async () => {
  const sheet = await utilitySheet([
    '@import "tailwindcss"; @plugin "./local.js"; @config "./config.js";',
    '@theme { --color-ink: #110011; --background-image-photo: url(https://example.org/a); }',
    '@theme inline { --color-paper: var(--paper); }',
    'body { color: gold } @utility local { color: orange }',
  ].join('\n'))
  const css = await sheet(['bg-ink', 'text-paper', 'bg-photo', 'local', 'bg-[url(/photo.png)]',
    '[&_div]:bg-red-500', '[background:image-set("photo.png"_1x)]', 'bg-[red;}body{display:none]'])
  assert.match(css, /background-color: var\(--color-ink, #110011\)/)
  assert.match(css, /color: var\(--paper\)/)
  assert.doesNotMatch(css, /body|local|photo|url\(|red-500|@import|@plugin|@config/)
  const broken = await utilitySheet('@theme { --color-ink:')
  assert.match(await broken(['flex']), /display: flex/)
  const reset = await utilitySheet('@theme { --*: initial; --color-ink: navy; }')
  assert.equal(await reset(['bg-blue-500']), '')
  assert.match(await reset(['bg-ink']), /navy/)
})

test('a missing responsive utility uses current theme overrides and leaves siblings alone', async t => {
  const sheet = await utilitySheet('@theme { --color-accent: #123456; --breakpoint-wide: 50rem; }')
  const browser = await launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } })
  const tokens = ['bg-accent', 'px-2', 'wide:px-6', 'rounded-lg', 'shadow-md']
  await page.setContent('<!doctype html><style>@layer theme { :root { --spacing: 5px; --radius-lg: 30px } }</style>' +
    '<button class="' + tokens.join(' ') + '">Buy</button><button>Help</button>')
  const styles = () => page.locator('button').evaluateAll(buttons => buttons.map(button => {
    const { backgroundColor, borderRadius, paddingLeft, boxShadow } = getComputedStyle(button)
    return { backgroundColor, borderRadius, paddingLeft, boxShadow }
  }))
  const [, original] = await styles()
  await page.addStyleTag({ content: await sheet(tokens) })
  const [chosen, sibling] = await styles()
  assert.equal(chosen.backgroundColor, 'rgb(18, 52, 86)')
  assert.equal(chosen.borderRadius, '30px')
  assert.equal(chosen.paddingLeft, '10px')
  assert.notEqual(chosen.boxShadow, 'none')
  assert.deepEqual(sibling, original)
  await page.setViewportSize({ width: 900, height: 480 })
  assert.equal((await styles())[0].paddingLeft, '30px')
})
