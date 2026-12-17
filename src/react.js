import { appSnapshot } from './app-snapshot.js'
import { jsxChange, jsxCandidates, matchesModule } from './jsx-source.js'
import { utilitySheet } from './utilities.js'
import { moduleChange, previewModule } from './css-modules.js'
import { matchViteStyles, viteChanges } from './vite-styles.js'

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
        !record.className && !record.classOptions && !record.cssModule && !record.text && !record.style) continue
    const { tag } = record
    if (!index.has(tag)) index.set(tag, [])
    sample.removeAttribute('style')
    for (const [name, value] of record.properties) sample.style.setProperty(name, value)
    index.get(tag).push({ i, style: styleKey(sample.style), record,
      pattern: record.cssModule && new RegExp(record.cssModule.pattern),
      options: record.classOptions?.map(normalize) })
  }
  // Limit stylesheet matching to unique, direct class and ID rules.
  const styles = [...document.querySelectorAll('style[data-vite-dev-id]')]
  const sheets = styles.map(el => ({ path: el.getAttribute('data-vite-dev-id'), text: el.textContent }))
  const bindings = new Map()
  function collect(rules, index) {
    for (const rule of rules) {
      if (rule.cssRules && !rule.selectorText) collect(rule.cssRules, index)
      if (!rule.selectorText) continue
      for (const selector of rule.selectorText.split(',').map(s => s.trim())) {
        if (!/^[.#][a-zA-Z_][\w-]*$/.test(selector)) continue
        const hits = document.querySelectorAll(selector)
        if (hits.length !== 1) continue
        const [node] = hits
        if (!bindings.has(node)) bindings.set(node, new Map())
        const entries = bindings.get(node)
        if (!entries.has(index)) entries.set(index, new Set())
        entries.get(index).add(selector)
      }
    }
  }
  styles.forEach((style, index) => { if (style.sheet) collect(style.sheet.cssRules, index) })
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
    const choices = group.filter(({ record: r, style: expected, options, pattern }) => {
      if (owner && r.component && !r.link && r.component !== owner) return false
      if (r.id != null && r.id !== node.id || r.testId != null && r.testId !== testId) return false
      if (r.href && node.getAttribute('href') !== r.href) return false
      if (pattern && !pattern.test(classes)) return false
      if (options && !options.includes(classes)) return false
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
    for (const { i, options, pattern } of choices) {
      const repeated = pattern && document.getElementsByClassName(classes).length !== 1
      const ambiguous = options && options.filter(value => value === classes).length !== 1
      if (repeated || ambiguous || !records[i].editable || found.has(i) || choices.length !== 1) {
        found.set(i, null)
        continue
      }
      const { x, y, width: w, height: h } = node.getBoundingClientRect()
      const visible = w >= 4 && h >= 4 && x < innerWidth && y < innerHeight && x + w > 0 && y + h > 0 &&
        getComputedStyle(node).visibility === 'visible'
      const name = normalize(node.getAttribute('aria-label') || node.innerText || node.textContent || '').slice(0, 44)
      const rules = [...(bindings.get(node) ?? [])].map(([index, selectors]) => ({ index, selectors: [...selectors] }))
      const singleImage = records[i].singleImage && node.querySelectorAll('img').length === 1
      found.set(i, visible ? { i, n, name, classes, rules, singleImage, box: { x, y, w, h } } : null)
    }
  }
  return { found: [...found.values()].filter(Boolean), sheets }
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

function applyPreview({ n, patch, properties, css, styles }) {
  const node = document.querySelectorAll('body *')[n]
  const visible = img => {
    const { width, height } = img.getBoundingClientRect()
    return width > 0 && height > 0 && img.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  }
  const images = styles.length ? [...node.querySelectorAll('img')].filter(visible) : []
  if (styles.length) {
    const sheets = document.querySelectorAll('style[data-vite-dev-id]')
    for (const { index, next } of styles) sheets[index].textContent = next
  }
  if (css) {
    const style = document.createElement('style')
    style.textContent = css
    document.head.append(style)
    // A missing base utility must precede responsive variants. Compile them
    // together, but do not alter any other element sharing those utilities.
    const marker = 'data-frogit-' + crypto.randomUUID()
    node.setAttribute(marker, '')
    for (const layer of style.sheet.cssRules) {
      if (layer.name !== 'utilities') continue
      for (const rule of layer.cssRules ?? []) {
        if (rule.selectorText) rule.selectorText = ':where([' + marker + '])' + rule.selectorText
      }
    }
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
  // A frame can keep its dimensions while the image inside collapses.
  if (images.some(img => !visible(img))) return null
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
        current.set(file, text)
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
  const vite = matchViteStyles(source, current, result.sheets)
  const elements = []
  for (const { i, classes, rules, singleImage, ...item } of result.found) {
    const record = { ...records[i], renderedClass: classes, singleImage }
    if (record.cssModule) {
      if (!current.has(record.cssModule.file)) continue
      source.matchStyle(record.cssModule.file)
    }
    const bindings = record.cssModule || record.classOptions ? [] :
      rules.map(rule => ({ ...rule, name: vite.get(rule.index) })).filter(rule => rule.name)
    elements.push({ ...item, record, bindings })
  }
  const targets = elements.map(({ name, box, record }) => ({
    tag: record.tag, name: name || record.id || record.component || record.tag,
    identifier: record.id, file: record.file, line: record.line, box,
  }))
  const sheet = themes.length ? await utilitySheet(themes.join('\n')) : null
  let last
  async function candidate({ n, record, bindings }, entry) {
    const { file, cssModule } = record
    const names = [file, ...bindings.map(rule => rule.name)]
    if (cssModule) names.push(cssModule.file)
    const previous = await entry.readMany(names)
    if (!previous.has(file)) return
    // Nearby commits often have identical sources. Skip repeated parsing.
    if (last?.record === record && names.every(name => last.previous.get(name) === previous.get(name))) return last.change
    const change = propose(n, record, bindings, previous)
    last = { record, previous, change }
    return change
  }
  function propose(n, record, bindings, previous, includeImage = false) {
    const { file, cssModule } = record
    const files = new Map()
    const jsx = jsxChange(current.get(file), record, previous.get(file))
    if (jsx) files.set(file, jsx.source)
    const patch = jsx?.patch ?? {}
    let module
    if (cssModule && matchesModule(current.get(file), record, previous.get(file))) {
      module = moduleChange(current.get(cssModule.file), previous.get(cssModule.file), cssModule)
      if (module) files.set(cssModule.file, module.source)
    }
    const styles = 'className' in patch ? [] : viteChanges(current, previous, record, bindings, includeImage)
    for (const { name, next } of styles) files.set(name, next)
    async function preview() {
      let missing = []
      const { png, result: bounds } = await snapshot.draw(async tab => {
        if (module && !await tab.evaluate(previewModule, { n, patch: module.patch })) return null
        let css = ''
        if (patch.className) {
          const tokens = patch.className.split(/\s+/).filter(Boolean)
          const existing = new Set(record.renderedClass.split(/\s+/))
          // Tailwind uses group and peer to mark another node for a variant.
          // These markers need no declarations of their own.
          const added = tokens.filter(token => !existing.has(token) &&
            !(sheet && /^(?:group|peer)(?:\/[^/]+)?$/.test(token)))
          if (added.length) missing = await tab.evaluate(missingClasses, added)
          if (sheet && missing.length) css = await sheet(tokens)
        }
        const bounds = await tab.evaluate(applyPreview, { n, patch, properties: cssProperties(patch.style), css, styles })
        if (css) missing = await tab.evaluate(missingClasses, missing)
        return bounds
      })
      return { png, bounds, missing }
    }
    const retry = !includeImage && record.singleImage && styles.length
      ? () => propose(n, record, bindings.filter(rule => files.has(rule.name)), previous, true)
      : undefined
    return { files, preview, retry }
  }
  return { now, current, elements, targets, candidate, page: source.page || snapshot.path, blocked: snapshot.blocked }
}
