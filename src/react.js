import { appSnapshot } from './app-snapshot.js'
import { jsxChange, jsxCandidates } from './jsx-source.js'
import { utilitySheet } from './utilities.js'

// Numeric React styles are lengths unless they are zero, custom properties
// or unitless CSS values. Use the same conversion to match and to preview.
function cssProperties(styles) {
  const unitless = /^(?:animationIterationCount|aspectRatio|borderImage(?:Outset|Slice|Width)|box(?:Flex|FlexGroup|OrdinalGroup)|columnCount|columns|flex(?:Grow|Positive|Shrink|Negative|Order)?|grid(?:Area|Row|Column)(?:End|Span|Start)?|fontWeight|lineClamp|lineHeight|opacity|order|orphans|scale|tabSize|widows|zIndex|zoom|fillOpacity|floodOpacity|stopOpacity|stroke(?:Dasharray|Dashoffset|Miterlimit|Opacity|Width)|WebkitLineClamp)$/
  return Object.entries(styles ?? {}).map(([name, value]) => {
    const custom = name.startsWith('--')
    const key = custom ? name : name.replace(/[A-Z]/g, c => '-' + c.toLowerCase()).replace(/^ms-/, '-ms-')
    const px = typeof value === 'number' && value && !custom && !unitless.test(name)
    return [key, px ? value + 'px' : String(value)]
  })
}

// Match both ways. A component rendered twice, even below the fold, would
// edit two instances. Multiple source candidates are equally unsafe to pick.
function inspectApp({ records, owners }) {
  const normalize = value => value.replace(/\s+/g, ' ').trim()
  const index = new Map()
  const sample = document.createElement('div')
  const styleKey = style => JSON.stringify(Array.from(style).sort().map(k => [k, style.getPropertyValue(k)]))
  for (const [i, record] of records.entries()) {
    if (record.editable && !record.id && !record.testId && !record.ariaLabel &&
        !record.className && !record.text && !record.style) continue
    const { tag } = record
    if (!index.has(tag)) index.set(tag, [])
    sample.removeAttribute('style')
    for (const [name, value] of record.properties) sample.style.setProperty(name, value)
    index.get(tag).push({ i, style: styleKey(sample.style), record })
  }
  const found = new Map()
  const nodes = document.querySelectorAll('body *')
  const aligned = owners.length === nodes.length && owners.every(([tag], i) => nodes[i].localName === tag)
  for (const [n, node] of nodes.entries()) {
    const group = index.get(node.localName)
    if (!group) continue
    const owner = aligned && owners[n][1]
    const style = styleKey(node.style)
    const classes = normalize(node.getAttribute('class') || '')
    const testId = node.getAttribute('data-testid') || ''
    const label = node.getAttribute('aria-label') || ''
    const choices = group.filter(({ record: r, style: expected }) => {
      if (owner && r.component && !r.link && r.component !== owner) return false
      if (r.id != null && r.id !== node.id || r.testId != null && r.testId !== testId) return false
      if (r.href && node.getAttribute('href') !== r.href) return false
      if (r.className != null && normalize(r.className) !== classes) return false
      if (r.editable && (r.ariaLabel !== label || expected !== style)) return false
      if (r.text !== null && (node.childElementCount || normalize(r.text) !== normalize(node.textContent))) return false
      // Native children must still be present in order. Additional children
      // may come from components or expressions nested between them.
      let child = node.firstElementChild
      for (const tag of r.children) {
        while (child && child.localName !== tag) child = child.nextElementSibling
        if (!child) return false
        child = child.nextElementSibling
      }
      return true
    })
    for (const { i } of choices) {
      if (!records[i].editable || found.has(i) || choices.length !== 1) {
        found.set(i, null)
        continue
      }
      const { x, y, width: w, height: h } = node.getBoundingClientRect()
      const visible = w >= 4 && h >= 4 && x < innerWidth && y < innerHeight && x + w > 0 && y + h > 0 &&
        getComputedStyle(node).visibility === 'visible'
      const name = normalize(node.getAttribute('aria-label') || node.innerText || node.textContent || '').slice(0, 44)
      found.set(i, visible ? { i, n, name, box: { x, y, w, h } } : null)
    }
  }
  return [...found.values()].filter(Boolean)
}

function missingClasses(tokens) {
  const missing = new Map(tokens.map(token => ['.' + CSS.escape(token), token]))
  const visited = new Set()
  function scan(sheet) {
    if (!sheet || visited.has(sheet) || !missing.size) return
    visited.add(sheet)
    for (const rule of sheet.cssRules ?? []) {
      if (rule.styleSheet) scan(rule.styleSheet)
      if (rule.cssRules) scan(rule)
      if (!rule.selectorText) continue
      for (const name of missing.keys()) {
        const at = rule.selectorText.indexOf(name)
        if (at >= 0 && !/[\w-]/.test(rule.selectorText[at + name.length] || '')) missing.delete(name)
      }
    }
  }
  for (const sheet of document.styleSheets) {
    try { scan(sheet) } catch { /* An unavailable stylesheet has no usable rules. */ }
  }
  return [...missing.values()]
}

function applyPreview({ n, patch, properties, css }) {
  const node = document.querySelectorAll('body *')[n]
  if (css) {
    const style = document.createElement('style')
    style.textContent = css
    document.head.append(style)
  }
  if ('className' in patch) {
    if (patch.className) node.setAttribute('class', patch.className)
    else node.removeAttribute('class')
  }
  if ('style' in patch) {
    node.removeAttribute('style')
    for (const [name, value] of properties) node.style.setProperty(name, value)
  }
  if ('text' in patch) node.textContent = patch.text
  const { x, y, width: w, height: h } = node.getBoundingClientRect()
  return { x, y, w, h }
}

async function readSources(source) {
  const current = new Map()
  const records = [], themes = []
  const files = [...source.components, ...source.styles]
  for (let i = 0; i < files.length; i += 12) {
    const batch = files.slice(i, i + 12)
    const bodies = await Promise.all(batch.map(file => source.working(file)))
    for (const [j, text] of bodies.entries()) {
      if (!text) continue
      const file = batch[j]
      if (/\.css$/i.test(file)) {
        if (/@(?:theme\b|tailwind\b|import\s+['"]tailwindcss)/.test(text)) themes.push(text)
      } else if (/<[a-zA-Z]/.test(text)) {
        current.set(file, text)
        records.push(...jsxCandidates(file, text))
      }
    }
  }
  return { current, records, themes }
}

export async function reactPage(browser, source, viewport) {
  const { current, records, themes } = await readSources(source)
  if (!records.some(r => r.editable)) throw new Error('No supported JSX found. Check the tracked component files and their syntax.')
  const snapshot = await appSnapshot(browser, source.url, viewport)
  const { png: now, result } = await snapshot.draw(tab => tab.evaluate(inspectApp, {
    owners: snapshot.owners, records: records.map(record => ({ ...record, properties: cssProperties(record.style) })),
  }))
  const elements = result.map(({ i, ...item }) => ({ ...item, record: records[i] }))
  const targets = elements.map(({ name, box, record }) => ({
    tag: record.tag, name: name || record.id || record.component || record.tag,
    identifier: record.id, file: record.file, line: record.line, box,
  }))
  const sheet = themes.length ? await utilitySheet(themes.join('\n')) : null
  async function candidate({ n, record }, entry) {
    const { file } = record
    const change = jsxChange(current.get(file), record, await entry.read(file))
    if (!change) return
    const { patch } = change
    async function preview() {
      const { png, result: bounds } = await snapshot.draw(async tab => {
        let css = ''
        if (sheet && patch.className) {
          const tokens = patch.className.split(/\s+/).filter(Boolean)
          css = await sheet(await tab.evaluate(missingClasses, tokens))
        }
        return tab.evaluate(applyPreview, { n, patch, properties: cssProperties(patch.style), css })
      })
      return { png, bounds }
    }
    return { files: new Map([[file, change.source]]), preview }
  }
  return { now, current, elements, targets, candidate, page: source.page || snapshot.path, blocked: snapshot.blocked }
}
