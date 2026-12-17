// Enumerate only class expressions whose possible outputs can be read from
// literal strings. Conditions are never run. Remember which spans contribute
// to each output so the rendered branch can be changed independently.
const limit = 32
const empty = [{ value: '', slots: [] }]

function join(left, right, separate) {
  if (!left || !right || left.length * right.length > limit) return
  return left.flatMap(a => right.map(b => ({
    value: a.value + (separate && a.value && b.value ? ' ' : '') + b.value,
    slots: [...a.slots, ...b.slots],
  })))
}

function method(node, name) {
  return node?.type === 'CallExpression' && node.callee.type === 'MemberExpression' &&
    !node.callee.computed && node.callee.property.name === name
}

export function classExpression(node) {
  const slots = []
  function string(part, value) {
    if (value == null || slots.length >= 64) return
    const index = slots.push({ start: part.start, end: part.end, type: part.type, value }) - 1
    return [{ value, slots: [index] }]
  }
  function options(expr, optional = false) {
    if (!expr) return
    if (expr.type === 'StringLiteral') return string(expr, expr.value)
    if (expr.type === 'TemplateLiteral') {
      let result = empty
      for (const [i, part] of expr.quasis.entries()) {
        result = join(result, string(part, part.value.cooked))
        if (i < expr.expressions.length) result = join(result, options(expr.expressions[i]))
        if (!result) return
      }
      return result
    }
    if (expr.type === 'ConditionalExpression') {
      const yes = options(expr.consequent, optional), no = options(expr.alternate, optional)
      if (yes && no && yes.length + no.length <= limit) return [...yes, ...no]
      return
    }
    if (optional) {
      if (expr.type === 'NullLiteral' || (expr.type === 'BooleanLiteral' && !expr.value)) return empty
      if (expr.type === 'LogicalExpression' && expr.operator === '&&') {
        const on = options(expr.right, true)
        if (on && on.length < limit) return [...on, ...empty]
        return
      }
    }
    if (expr.type !== 'CallExpression') return
    if (method(expr, 'trim') && !expr.arguments.length && expr.callee.object.type === 'TemplateLiteral') {
      return options(expr.callee.object)?.map(option => ({ ...option, value: option.value.trim() }))
    }
    let args
    if (expr.callee.type === 'Identifier' && ['cn', 'clsx', 'classNames'].includes(expr.callee.name)) {
      args = expr.arguments
    } else if (method(expr, 'join') && expr.arguments.length === 1 && expr.arguments[0].value === ' ') {
      const filter = expr.callee.object
      if (method(filter, 'filter') && filter.arguments.length === 1 && filter.arguments[0].name === 'Boolean' &&
          filter.callee.object.type === 'ArrayExpression') args = filter.callee.object.elements
    }
    if (!args) return
    let result = empty
    for (const arg of args) {
      result = join(result, options(arg, true), true)
      if (!result) return
    }
    return result
  }
  const variants = options(node, true)
  if (variants && slots.length) return { start: node.start, end: node.end, slots, variants }
}

// Compare the surrounding source exactly, including conditions, helper names,
// argument order and all syntax between literals. Changed logic has no mapping.
function structure(source, plan) {
  let offset = plan.start
  const parts = []
  for (const { start, end, type } of plan.slots) {
    parts.push(source.slice(offset, start), type)
    offset = end
  }
  parts.push(source.slice(offset, plan.end))
  return JSON.stringify(parts)
}

const normalize = value => value.replace(/\s+/g, ' ').trim()

export function changeClasses(now, current, old, previous, rendered) {
  if (!current || !previous || typeof rendered !== 'string' ||
      structure(now, current) !== structure(old, previous)) return null
  const matches = current.variants.filter(v => normalize(v.value) === normalize(rendered))
  if (matches.length !== 1) return null
  const active = matches[0]
  const value = previous.variants[current.variants.indexOf(active)].value
  if (normalize(value) === normalize(rendered)) return null
  const edits = []
  for (const index of active.slots) {
    const slot = current.slots[index], prior = previous.slots[index]
    if (slot.value === prior.value) continue
    edits.push({ start: slot.start, end: slot.end, after: old.slice(prior.start, prior.end) })
  }
  return { edits, value }
}
