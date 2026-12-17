import { restoreElement } from './element-source.js'
import { jsxCandidates } from './jsx-source.js'

// Vite labels development styles with the source path. Transformed output
// (including PostCSS plugins) cannot be used as a source location.
export function matchViteStyles(source, current, sheets) {
  const matches = new Map()
  for (const [index, { path, text }] of sheets.entries()) {
    const file = source.viteStyle(path)
    if (!file || file.endsWith('.module.css') || text !== current.get(file)) continue
    if (matches.has(file)) matches.set(file, null)
    else matches.set(file, index)
  }
  const styles = new Map()
  for (const [file, index] of matches) {
    if (index == null) continue
    source.matchStyle(file)
    styles.set(index, file)
  }
  return styles
}

// A stable, unique source class or ID can survive a layout change. Require
// the same selector and component in both revisions, never a child index.
export function viteChanges(current, previous, record, bindings, includeImage = false) {
  const matches = []
  const { file, tag, component } = record
  const changed = bindings.filter(({ name }) => previous.has(name) && previous.get(name) !== current.get(name))
  if (!changed.length) return matches
  const earlier = jsxCandidates(file, previous.get(file))
  for (const { index, name, selectors } of changed) {
    const wanted = []
    for (const selector of selectors) {
      const token = selector.slice(1)
      const hits = earlier.filter(el => selector.startsWith('#') ?
        el.id === token : el.className?.split(/\s+/).includes(token))
      if (hits.length !== 1) continue
      const [prior] = hits
      if (!prior.editable || prior.tag !== tag || prior.component !== component ||
          prior.id !== record.id || prior.testId !== record.testId) continue
      wanted.push(selector)
      if (includeImage && record.singleImage && prior.singleImage) wanted.push(selector + ' img')
    }
    if (!wanted.length) continue
    const before = current.get(name)
    const next = restoreElement({
      current: new Map([[name, before]]), previous: new Map([[name, previous.get(name)]]),
      selectors: wanted, key: { tag, id: record.id },
    }).get(name)
    if (next !== before) matches.push({ name, index, next })
  }
  return matches
}
