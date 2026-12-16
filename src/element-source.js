import { parse } from 'parse5'
import postcss from 'postcss'
import { compose } from './changes.js'

const excluded = new Set(['html', 'body', 'root', 'head', 'script', 'style', 'template', 'noscript'])
const attr = (node, name) => node.attrs.find(a => a.name === name)?.value
const classes = node => (attr(node, 'class') ?? '').split(/[\t\n\f\r ]+/)

// Source locations let us keep all markup outside the two edited ranges byte for byte.
function documentParts(text) {
  const malformed = []
  const doc = parse(text, {
    sourceCodeLocationInfo: true,
    scriptingEnabled: false,
    onParseError(error) {
      if (error.code.includes('attribute')) malformed.push(error.startOffset)
    },
  })
  const nodes = [], sheets = []
  const stack = [doc]
  while (stack.length) {
    const node = stack.pop()
    const children = node.childNodes ?? []
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i])
    if (!node.tagName) continue
    nodes.push(node)
    const loc = node.sourceCodeLocation
    if (node.tagName !== 'style' || !loc?.endTag ||
        !/^(text\/css)?$/i.test(attr(node, 'type') || '')) continue
    const start = loc.startTag.endOffset
    sheets.push({ start, css: text.slice(start, loc.endTag.startOffset),
      context: [attr(node, 'id'), attr(node, 'media')] })
  }
  function validTag(node) {
    const tag = node.sourceCodeLocation?.startTag
    return tag && !malformed.some(offset => tag.startOffset <= offset && offset < tag.endOffset)
  }
  return { nodes, sheets, validTag }
}

function unique(nodes, matches) {
  const hits = nodes.filter(matches)
  return hits.length === 1 ? hits[0] : null
}

// The browser's index identifies the current node only. A sibling may have
// moved or disappeared since the earlier revision.
function pair(now, old, key) {
  const sameTag = node => node.tagName === key.tag.toLowerCase()
  const current = now.filter(sameTag)
  const previous = old.filter(sameTag)
  const node = current[key.index]
  if (!node?.sourceCodeLocation?.startTag || (attr(node, 'id') || '') !== (key.id || '')) return
  if (key.id) {
    const byId = item => attr(item, 'id') === key.id
    const prior = unique(old, byId)
    if (unique(now, byId) === node && prior && sameTag(prior)) return [node, prior]
    return
  }
  const matches = new Set()
  for (const name of key.classes ?? []) {
    const hasClass = item => classes(item).includes(name)
    if (!hasClass(node)) return
    if (unique(current, hasClass) !== node) continue
    const prior = unique(previous, hasClass)
    if (prior) matches.add(prior)
  }
  if (!matches.size && current.length === 1 && previous.length === 1) matches.add(previous[0])
  const [prior] = matches
  if (matches.size === 1 && !attr(prior, 'id')) return [node, prior]
}

function markupEdits(now, old, [node, prior]) {
  const loc = node.sourceCodeLocation
  const prev = prior.sourceCodeLocation
  const edits = []
  if (attr(node, 'style') !== attr(prior, 'style')) {
    const style = loc.attrs?.style
    const previous = prev.attrs?.style
    // In unquoted HTML a trailing slash can be part of the last attribute.
    // Use the parser's boundary instead of searching backwards from '>'.
    const end = style?.endOffset ?? Object.values(loc.attrs ?? {}).reduce(
      (pos, item) => Math.max(pos, item.endOffset), loc.startOffset + 1 + node.tagName.length)
    let start = style?.startOffset ?? end
    if (!previous && now[start - 1] === ' ') start--
    let after = previous ? old.slice(previous.startOffset, previous.endOffset) : ''
    if (after && !style) after = ' ' + after
    if (after && now[end] === '/' && !/["']$/.test(after)) after += ' '
    edits.push({ start, end, after })
  }
  const simple = item => item.childNodes.every(n => n.nodeName === '#text')
  if (simple(node) && simple(prior) && node.childNodes[0]?.value !== prior.childNodes[0]?.value) {
    const start = loc.startTag.endOffset, end = loc.endTag?.startOffset ?? loc.endOffset
    const after = old.slice(prev.startTag.endOffset, prev.endTag?.startOffset ?? prev.endOffset)
    if (!after.includes('<') && !now.slice(start, end).includes('<')) edits.push({ start, end, after })
  }
  return edits
}

// Match each selector in the same file and the same conditional context.
// Duplicates on either side have no reliable pairing.
function indexRules(sheets, selectors) {
  const index = new Map()
  for (const { css, start = 0, context = [] } of sheets) {
    const root = postcss.parse(css, { from: undefined })
    const offset = start + Number(/^[\uFEFF\uFFFE]/.test(css))
    root.walkRules(rule => {
      const scope = [...context]
      for (let parent = rule.parent; parent !== root; parent = parent.parent) {
        if (parent.type !== 'atrule' || !/^(media|supports|container|layer)$/i.test(parent.name)) return
        scope.push([parent.name, parent.params])
      }
      for (const selector of rule.selectors) {
        if (!selectors.has(selector)) continue
        const key = JSON.stringify([scope, selector])
        index.set(key, index.has(key) ? null : { rule, selector, offset })
      }
    })
  }
  return index
}

const declarations = rule => rule.nodes.filter(node => node.type === 'decl')
const signature = rule => JSON.stringify(declarations(rule).map(d => [d.prop, d.value, !!d.important]))
const simpleRule = rule => rule.nodes.every(n => n.type === 'decl' || n.type === 'comment')

function renderRule(rule, names, prior) {
  const copy = rule.clone()
  if (names.length !== rule.selectors.length) copy.selector = names.join(', ')
  if (prior) {
    const wanted = declarations(prior)
    const slots = declarations(copy)
    for (const [i, decl] of slots.entries()) {
      if (!wanted[i]) decl.remove()
      else {
        const restored = wanted[i].clone()
        restored.raws.before = decl.raws.before
        decl.replaceWith(restored)
      }
    }
    for (const extra of wanted.slice(slots.length)) copy.append(extra.clone())
  }
  return copy.toString()
}

function cssEdits(now, old, selectors) {
  if (!selectors.size || !now.length || !old.length) return []
  const current = indexRules(now, selectors)
  const previous = indexRules(old, selectors)
  const changes = new Map()
  for (const [key, item] of current) {
    const prior = previous.get(key)?.rule
    if (!item || !prior || !simpleRule(item.rule) || !simpleRule(prior)) continue
    const { rule, selector, offset } = item
    if (signature(rule) === signature(prior)) continue
    if (!changes.has(rule)) changes.set(rule, { offset, replacements: new Map() })
    changes.get(rule).replacements.set(selector, prior)
  }

  const edits = []
  for (const [rule, { offset, replacements }] of changes) {
    // A shared declaration block must split in place. Keeping the other
    // selectors in the original rule also preserves their cascade order.
    const groups = new Map()
    for (const selector of rule.selectors) {
      const prior = replacements.get(selector)
      if (!groups.has(prior)) groups.set(prior, [])
      groups.get(prior).push(selector)
    }
    if (groups.size > 1 && rule.raws.selector) continue
    const pieces = [...groups].map(([prior, names]) => renderRule(rule, names, prior))
    edits.push({ start: offset + rule.source.start.offset, end: offset + rule.source.end.offset,
      after: pieces.join(rule.raws.before) })
  }
  return edits
}

export function restoreElement({ current, previous, page, selectors, key }) {
  const result = new Map(current)
  if (!key?.tag || excluded.has(key.tag.toLowerCase()) || key.id === 'root') return result
  const wanted = new Set(selectors.filter(s => !/^(?:html|body|:root|#root|\*)$/i.test(s)))
  for (const [file, now] of current) {
    const old = previous.get(file)
    if (typeof now !== 'string' || typeof old !== 'string' || now === old) continue
    let sheets, earlier, edits = []
    if (file === page) {
      const a = documentParts(now), b = documentParts(old)
      const matched = pair(a.nodes, b.nodes, key)
      if (matched && a.validTag(matched[0]) && b.validTag(matched[1])) edits = markupEdits(now, old, matched)
      sheets = a.sheets
      earlier = b.sheets
    } else if (/\.css$/i.test(file)) {
      sheets = [{ css: now }]
      earlier = [{ css: old }]
    } else continue
    try {
      edits.push(...cssEdits(sheets, earlier, wanted))
    } catch (error) {
      if (error.name !== 'CssSyntaxError') throw error
    }
    if (edits.length) result.set(file, compose(now, edits))
  }
  return result
}
