import { readFile } from 'node:fs/promises'

export async function example() {
  const [html, before, after] = await Promise.all([
    readFile(new URL('../examples/shop/index.html', import.meta.url)),
    readFile(new URL('../examples/shop/shop.css', import.meta.url), 'utf8'),
    readFile(new URL('../examples/shop/edited.css', import.meta.url), 'utf8'),
  ])
  return {
    name: 'Record shop',
    revision: 'sample',
    page: 'index.html',
    skipped: 0,
    edits: new Map([['shop.css', { before, after }]]),
    asset: file => file === 'index.html' ? html : null,
  }
}
