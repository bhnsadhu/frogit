import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const output = process.argv[2] ?? fileURLToPath(new URL('../.work/Frogit.html', import.meta.url))
const asset = (file, encoding = 'utf8') => readFile(new URL('../public/' + file, import.meta.url), encoding)
const [page, style, font, license, logo, app, selection, sample] = await Promise.all([
  asset('index.html'), asset('style.css'), asset('inter.woff2', 'base64'), asset('OFL.txt'),
  asset('logo.svg'), asset('app.js'), asset('selection.js'), asset('sample.json'),
])

function embed(source, token, value) {
  if (!source.includes(token)) throw new Error('Missing offline template marker: ' + token)
  return source.replaceAll(token, () => value)
}

function literal(value) {
  return JSON.stringify(value).replaceAll('<', '\\u003c')
    .replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029')
}

const css = embed(style, './inter.woff2', 'data:font/woff2;base64,' + font)
const icon = 'data:image/svg+xml;base64,' + Buffer.from(logo).toString('base64')
const script = [
  'globalThis.frogitSample = ' + literal(JSON.parse(sample)) + ';',
  'globalThis.frogitLogo = ' + literal(logo) + ';',
  embed(app, "import { hitTest } from './selection.js'", selection.replace(/^export /gm, '')),
].join('\n')

let html = embed(page, '"./logo.svg"', '"' + icon + '"')
html = embed(html, '<link rel="stylesheet" href="./style.css">', '<style>\n/* ' + license + ' */\n' + css + '</style>')
html = embed(html, '<script type="module" src="./app.js"></script>',
  '<script type="module">\n' + script.replace(/<\/script/gi, '<\\/script') + '\n</script>')
await mkdir(dirname(output), { recursive: true })
await writeFile(output, html)
