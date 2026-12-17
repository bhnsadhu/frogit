import { posix } from 'node:path'
import postcss from 'postcss'
import { safeName } from './project.js'
import { restoreElement } from './element-source.js'

// A bare or rebound import can point at something other than this stylesheet.
// Restrict each alias to direct property reads across the entire component file.
export function moduleImports(file, program) {
  const imports = new Map()
  for (const node of program.body) {
    if (node.type !== 'ImportDeclaration' || node.importKind === 'type') continue
    const path = node.source.value
    if (!/^\.\.?\//.test(path) || !path.endsWith('.module.css')) continue
    const target = posix.join(posix.dirname(file), path)
    const stem = posix.basename(target, '.module.css')
    if (!safeName(target) || !/^[\w-]+$/.test(stem)) continue
    for (const spec of node.specifiers) {
      if (spec.type === 'ImportDefaultSpecifier') imports.set(spec.local.name, target)
    }
  }
  function check(node, parent) {
    if (!node?.type || !imports.size || node.type === 'ImportDeclaration') return
    if (node.type === 'Identifier' && parent.type !== 'MemberExpression') {
      imports.delete(node.name)
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) for (const item of child) check(item, node)
      else if (child?.type) check(child, node)
    }
  }
  check(program)
  return attr => {
    const expr = attr?.value?.expression
    if (expr?.type !== 'MemberExpression' || expr.object.type !== 'Identifier') return
    const file = imports.get(expr.object.name)
    if (!file) return
    const name = expr.computed ? expr.property.value : expr.property.name
    if (typeof name !== 'string' || !/^[A-Za-z_][\w-]*$/.test(name)) return
    const stem = posix.basename(file, '.module.css')
    const folder = posix.basename(posix.dirname(file))
    const prefix = stem === 'index' && folder !== 'pages' && /^[\w-]+$/.test(folder) ? folder : stem
    // Vite, Next Turbopack and Next webpack each emit a different local name.
    const pattern = '^(?:_' + name + '_[a-z0-9]{1,5}_[1-9][0-9]*|' +
      stem + '-module__[\\w-]+__' + name + '|' + prefix + '_' + name + '__[\\w-]+)$'
    return { file, name, pattern }
  }
}

function declarations(css, selector) {
  const root = postcss.parse(css, { from: undefined })
  const matches = []
  root.walkRules(rule => {
    if (rule.selectors.includes(selector)) matches.push(rule)
  })
  const [rule] = matches
  if (matches.length !== 1 || rule.parent !== root || rule.selector !== selector) return
  const body = []
  for (const item of rule.nodes) {
    if (item.type === 'comment') continue
    // Composition, nested rules, animations and assets need the app's build
    // step. Never load resources from an earlier commit in the preview.
    if (item.type !== 'decl' || /^(?:composes?|animation|animation-name)$/i.test(item.prop) ||
        /[\\@{};<>]|\/\*|(?:url|src|image(?:-set)?|paint|expression)\s*\(/i.test(item.toString())) return
    body.push(item.toString() + ';')
  }
  return body.join(' ')
}

export function moduleChange(currentCSS, previousCSS, { file, name }) {
  if (!currentCSS || !previousCSS || currentCSS === previousCSS) return null
  const selector = '.' + name
  try {
    const before = declarations(currentCSS, selector)
    const after = declarations(previousCSS, selector)
    if (before == null || after == null || before === after) return null
    const result = restoreElement({
      current: new Map([[file, currentCSS]]), previous: new Map([[file, previousCSS]]),
      key: { tag: 'div' }, selectors: [selector],
    })
    const source = result.get(file)
    if (source !== currentCSS) return { source, patch: { before, after, file } }
  } catch (error) {
    if (error.name !== 'CssSyntaxError') throw error
  }
  return null
}

// Runs in the isolated, script-disabled copy. Replacing the CSSOM declaration
// block in place preserves cascade order and lets removed properties disappear.
export function previewModule({ n, patch }) {
  const node = document.querySelectorAll('body *')[n]
  if (node?.classList.length !== 1) return false
  const [name] = node.classList
  if (document.getElementsByClassName(name).length !== 1) return false
  const selector = '.' + CSS.escape(name)
  let match
  for (const sheet of document.styleSheets) {
    let rules
    try { rules = sheet.cssRules } catch { continue }
    for (const rule of rules) {
      if (rule.selectorText !== selector) continue
      const path = sheet.ownerNode?.getAttribute('data-vite-dev-id')?.split('?')[0]
      if (match || (path && !path.replaceAll('\\', '/').endsWith('/' + patch.file))) return false
      match = rule
    }
  }
  if (!match) return false
  // Parse with the same browser to normalize shorthands, units and priorities.
  const expected = document.createElement('div').style
  expected.cssText = patch.before
  const paint = document.createElement('canvas').getContext('2d')
  const key = style => JSON.stringify([...style].sort().map(prop => {
    let value = style.getPropertyValue(prop)
    // Bundlers may shorten "white" to #fff or emit a numeric font weight.
    if (paint && /(?:^|-)color$/.test(prop) && !prop.startsWith('--') && CSS.supports('color', value) &&
        /^(?:[a-z]+|rgba?\(.+\))$/.test(value) && !/^(?:currentcolor|initial|inherit|unset|revert)$/.test(value)) {
      paint.fillStyle = value
      value = paint.fillStyle
    }
    if (prop === 'font-weight' && value === 'bold') value = '700'
    if (prop === 'font-weight' && value === 'normal') value = '400'
    return [prop, value, style.getPropertyPriority(prop)]
  }))
  if (key(expected) !== key(match.style)) return false
  match.style.cssText = patch.after
  return true
}
