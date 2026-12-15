import { diffArrays, diffLines } from 'diff'
import postcss from 'postcss'

export function compose(before, changes) {
  const sorted = [...changes].sort((a, b) => a.start - b.start || a.end - b.end)
  let cursor = 0
  const output = []
  for (const { start, end, after } of sorted) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < cursor || end < start || end > before.length) {
      throw new RangeError('Invalid or overlapping change ranges')
    }
    output.push(before.slice(cursor, start), after)
    cursor = end
  }
  output.push(before.slice(cursor))
  return output.join('')
}

// Pair siblings in document order. Matching on the selector or tag, rather than
// the text of a whole line, separates adjacent edits even in minified markup.
function pairs(left, right, before, after) {
  let oldKeys = left.map(n => n.key)
  let newKeys = right.map(n => n.key)
  // In lists with repeated sibling tags, anchor unchanged elements first.
  // Otherwise inserting the first row looks like rewriting every row.
  if (left.length !== right.length) {
    const originals = left.map(n => before.slice(n.start, n.end))
    const revisions = right.map(n => after.slice(n.start, n.end))
    const seen = new Set(originals)
    const shared = new Set(revisions.filter(value => seen.has(value)))
    const key = (value, fallback) => shared.has(value) ? '\0' + value : fallback
    oldKeys = originals.map((value, i) => key(value, oldKeys[i]))
    newKeys = revisions.map((value, i) => key(value, newKeys[i]))
  }
  const diff = diffArrays(oldKeys, newKeys, { maxEditLength: 256 })
  if (!diff) throw new RangeError('Too many structural changes')
  const result = []
  let i = 0, j = 0
  for (const part of diff) {
    if (part.removed) i += part.count
    else if (part.added) j += part.count
    else for (let k = 0; k < part.count; k++) result.push([i++, j++])
  }
  result.push([left.length, right.length])
  return result
}

function cssNodes(text, start, end) {
  const raw = text.slice(start, end)
  const base = start + Number(/^[\uFEFF\uFFFE]/.test(raw))
  const root = postcss.parse(raw, { from: undefined })
  function convert(node) {
    const start = base + node.source.start.offset
    const end = base + node.source.end.offset
    const label = node.selector ?? (node.name ? '@' + node.name + ' ' + node.params : node.prop || 'Comment')
    const item = { start, end, label, key: node.type + ':' + label }
    if (node.nodes?.length && node.nodes.every(n => n.type !== 'decl')
        && !/keyframes$/i.test(node.name)) {
      item.children = node.nodes.map(convert)
      item.open = item.children[0].start - node.nodes[0].raws.before.length
      item.close = end - 1
    } else if (node.type === 'rule') {
      item.declarations = new Map()
      for (const decl of node.nodes) {
        if (decl.type !== 'decl') continue
        const previous = item.declarations.get(decl.prop) ?? ''
        item.declarations.set(decl.prop, previous + decl.toString() + ';')
      }
    }
    return item
  }
  return root.nodes.map(convert)
}

const voidTags = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '))

function htmlNodes(text) {
  const root = { children: [] }
  const stack = [root]
  const tags = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:.-]*)(?:[^"'<>]|"[^"]*"|'[^']*')*>/g
  for (let match; (match = tags.exec(text));) {
    if (!match[2]) continue
    const [raw, closing, tag] = match
    const name = tag.toLowerCase()
    const parent = stack.at(-1)
    if (closing) {
      if (parent.name !== name) throw new Error('Unbalanced markup')
      parent.end = tags.lastIndex
      parent.close = match.index
      stack.pop()
      continue
    }
    const id = /\sid\s*=\s*(["'])(.*?)\1/i.exec(raw)?.[2]
    const cls = /\sclass(?:Name)?\s*=\s*(["'])(.*?)\1/i.exec(raw)?.[2]?.trim().split(/\s/)[0]
    const key = tag + (id ? '#' + id : '')
    const label = id || !cls ? key : tag + '.' + cls
    const item = { start: match.index, end: tags.lastIndex, open: tags.lastIndex, key, label, children: [], name }
    parent.children.push(item)
    if (voidTags.has(name) || raw.endsWith('/>')) continue
    if (['script', 'style', 'textarea', 'title'].includes(name)) {
      const close = new RegExp('</' + name + '\\s*>', 'ig')
      close.lastIndex = tags.lastIndex
      const ending = close.exec(text)
      if (!ending) throw new Error('Missing closing tag')
      item.close = ending.index
      item.end = tags.lastIndex = close.lastIndex
      if (name === 'style') item.children = cssNodes(text, item.open, item.close)
    } else {
      if (stack.length > 200) throw new RangeError('Markup nested too deeply')
      stack.push(item)
    }
  }
  if (stack.length !== 1) throw new Error('Unclosed element')
  return root.children
}

function describe(a, b) {
  if (!a.declarations || !b.declarations) return b.label
  const props = new Set([...a.declarations.keys(), ...b.declarations.keys()])
  const changed = [...props].filter(prop => a.declarations.get(prop) !== b.declarations.get(prop))
  return changed.length ? b.label + ' · ' + changed.join(', ') : b.label
}

function structuralChanges(before, after, left, right) {
  const changes = []
  function emit(start, end, from, to, label) {
    const replacement = after.slice(from, to)
    if (before.slice(start, end) !== replacement) {
      changes.push({ start, end, after: replacement, label: label.replace(/\s+/g, ' ').trim().slice(0, 96) })
    }
  }

  // Attach the separator to the inserted/deleted node. At the start of a
  // document the separator follows its node, at the end it precedes it.
  function gap(a, b, start, end, from, to, label) {
    if (!a.length && !b.length) return emit(start, end, from, to, label)
    if (!a.length || !b.length) {
      const adding = !a.length
      const nodes = adding ? b : a
      const source = adding ? after : before
      let lo = adding ? from : start, hi = adding ? to : end
      const separator = adding ? before.slice(start, end) : after.slice(from, to)
      const prefix = source.slice(lo, nodes[0].start)
      const suffix = source.slice(nodes.at(-1).end, hi)
      const leading = suffix === separator && (prefix !== separator || lo !== 0)
      if (leading) {
        hi -= separator.length
      } else if (prefix === separator) {
        lo += separator.length
      } else {
        return emit(start, end, from, to, nodes[0].label)
      }
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i]
        const next = nodes[i + 1]
        const boundary = next ? (leading ? node.end : next.start) : hi
        if (adding) {
          const offset = leading ? start : end
          emit(offset, offset, lo, boundary, 'Add ' + node.label)
        } else emit(lo, boundary, from, from, 'Remove ' + node.label)
        lo = boundary
      }
    } else if (a.length === b.length) {
      for (let i = 0; i < a.length; i++) {
        const e = a[i + 1]?.start ?? end, t = b[i + 1]?.start ?? to
        emit(start, e, from, t, b[i].label)
        start = e
        from = t
      }
    } else emit(start, end, from, to, b[0].label)
  }

  function compare(a, b, start, end, from, to, label) {
    let oldIndex = 0, newIndex = 0
    for (const [i, j] of pairs(a, b, before, after)) {
      const prev = a[i], next = b[j]
      gap(a.slice(oldIndex, i), b.slice(newIndex, j), start, prev?.start ?? end,
        from, next?.start ?? to, label)
      if (!prev) break
      if ((prev.children?.length || next.children?.length) && prev.close != null && next.close != null) {
        emit(prev.start, prev.open, next.start, next.open, next.label)
        compare(prev.children, next.children, prev.open, prev.close, next.open, next.close, next.label)
        emit(prev.close, prev.end, next.close, next.end, next.label)
      } else emit(prev.start, prev.end, next.start, next.end, describe(prev, next))
      oldIndex = i + 1
      newIndex = j + 1
      start = prev.end
      from = next.end
    }
  }
  compare(left, right, 0, before.length, 0, after.length, 'Document')
  return changes
}

function lineChanges(before, after) {
  const parts = diffLines(before, after, { maxEditLength: 512 })
  if (!parts) return [{ start: 0, end: before.length, after, label: 'File contents' }]
  const result = []
  let offset = 0, line = 1
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    if (part.added || part.removed) {
      const end = offset + (part.removed ? part.value.length : 0)
      const replacement = part.added ? part.value : parts[i + 1]?.added ? parts[++i].value : ''
      result.push({ start: offset, end, after: replacement, label: 'Line ' + line })
    }
    if (!part.added) {
      offset += part.value.length
      line += part.count
    }
  }
  return result
}

export function splitChanges(file, before, after) {
  if (before === after) return []
  try {
    let changes
    if (/\.css$/i.test(file)) {
      changes = structuralChanges(before, after, cssNodes(before, 0, before.length), cssNodes(after, 0, after.length))
    } else if (/\.(?:html?|jsx|tsx)$/i.test(file)) {
      const left = htmlNodes(before), right = htmlNodes(after)
      if (left.length || right.length) changes = structuralChanges(before, after, left, right)
    }
    if (changes && compose(before, changes) === after) return changes
  } catch {
    // Incomplete markup or CSS can still be reviewed as ordinary line edits.
  }
  return lineChanges(before, after)
}
