import { parse } from '@babel/parser'
import { compose } from './changes.js'
import { classExpression, changeClasses } from './jsx-classes.js'
import { moduleImports } from './css-modules.js'

// Only literal values can travel from an old revision. Never import a module,
// evaluate a prop, copy a callback, or replace a component's children.
function literal(node) {
  if (node?.type === 'StringLiteral') return node.value
  if (node?.type === 'TemplateLiteral' && !node.expressions.length) return node.quasis[0].value.cooked
}

function inlineStyle(node) {
  if (node?.type !== 'ObjectExpression') return
  const style = {}
  for (const prop of node.properties) {
    if (prop.type !== 'ObjectProperty' || prop.computed || prop.shorthand || prop.decorators?.length) return
    const key = prop.key.type === 'Identifier' ? prop.key.name : literal(prop.key)
    if (!key || key in style) return
    const value = prop.value
    let scalar = literal(value)
    if (value.type === 'NumericLiteral') scalar = value.value
    if (value.type === 'UnaryExpression' && value.operator === '-' && value.argument.type === 'NumericLiteral') {
      scalar = -value.argument.value
    }
    if (typeof scalar !== 'string' && !Number.isFinite(scalar)) return
    style[key] = scalar
  }
  return style
}

function label(children) {
  let result = ''
  for (const child of children) {
    if (child.type === 'JSXText') {
      // JSX strips indentation from multiline text while keeping interior spaces.
      const lines = child.value.replaceAll('\t', ' ').split(/\r\n?|\n/)
      result += lines.map((line, i) => {
        if (i) line = line.replace(/^ +/, '')
        if (i < lines.length - 1) line = line.replace(/ +$/, '')
        return line
      }).filter(Boolean).join(' ')
    } else {
      const value = child.type === 'JSXExpressionContainer' && literal(child.expression)
      if (typeof value !== 'string') return null
      result += value
    }
  }
  return result.trim() ? result : null
}

// A picture's sources describe the same image. Expressions or extra
// children would make it unsafe to restore a descendant selector.
function singleImage(node) {
  const content = parent => parent.children.filter(c => c.type !== 'JSXText' || c.value.trim())
  const children = content(node)
  if (children.length !== 1) return false
  const [child] = children
  const tag = child.openingElement?.name.name
  if (tag === 'img') return true
  if (tag !== 'picture') return false
  const tags = content(child).map(c => c.openingElement?.name.name)
  return tags.at(-1) === 'img' && tags.slice(0, -1).every(name => name === 'source')
}

function describe(file, node, tag, component, comments, resolveModule) {
  const open = node.openingElement
  const attrs = new Map()
  let editable = true
  for (const attr of open.attributes) {
    const name = attr.name?.name
    if (typeof name !== 'string' || attrs.has(name)) editable = false
    else attrs.set(name, attr)
  }
  if (['children', 'dangerouslySetInnerHTML', 'legacyBehavior'].some(name => attrs.has(name))) editable = false
  const value = name => {
    const attr = attrs.get(name)
    if (!attr) return ''
    const node = attr.value
    return literal(node?.type === 'JSXExpressionContainer' ? node.expression : node)
  }
  const id = value('id'), testId = value('data-testid'), className = value('className')
  const classAttr = attrs.get('className')
  const cssModule = resolveModule(classAttr)
  const plan = className == null && !cssModule ? classExpression(classAttr?.value?.expression) : null
  const style = attrs.has('style') ? inlineStyle(attrs.get('style').value?.expression) : null
  if (id == null || testId == null || (className == null && !plan && !cssModule) || style === undefined) editable = false
  const commented = range => range && comments.some(c => c.start >= range.start && c.end <= range.end)
  if (commented(attrs.get('className')) || commented(attrs.get('style'))) editable = false
  const content = { start: open.end, end: node.closingElement?.start ?? open.end }
  const text = commented(content) ? null : label(node.children)
  const element = { file, tag, component, start: node.start, line: node.loc.start.line,
    id, testId, className, style, text, ariaLabel: value('aria-label') ?? '' }
  if (tag === 'figure' && singleImage(node)) element.singleImage = true
  if (cssModule) element.cssModule = cssModule
  if (plan) element.classOptions = plan.variants.map(option => option.value)
  const insert = (open.typeParameters ?? open.typeArguments ?? open.name).end
  const children = node.children.filter(child => child.type === 'JSXElement')
    .map(child => child.openingElement.name.name).filter(name => typeof name === 'string' && /^[a-z]/.test(name))
  return { element, editable, attrs, content, children, insert, plan, href: value('href'), key: value('key') }
}

const excluded = new Set(['html', 'head', 'body', 'script', 'style', 'link', 'meta', 'title', 'template', 'noscript'])

function scan(file, source) {
  const records = []
  try {
    const plugins = ['jsx', 'decorators-legacy']
    if (/\.tsx?$/i.test(file)) plugins.push('typescript')
    const { program, comments } = parse(source, { sourceType: 'unambiguous', plugins, attachComment: false })
    const resolveModule = moduleImports(file, program)
    const links = new Set()
    for (const statement of program.body) {
      if (statement.type !== 'ImportDeclaration' || statement.source.value !== 'next/link') continue
      for (const spec of statement.specifiers) {
        if (spec.type === 'ImportDefaultSpecifier') links.add(spec.local.name)
      }
    }
    function visit(node, component) {
      if (!node?.type) return
      if (node.id?.name && (node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration' ||
          (node.type === 'VariableDeclarator' && /^[A-Z]/.test(node.id.name)))) component = node.id.name
      if (node.type === 'JSXElement') {
        const name = node.openingElement.name.name
        const tag = links.has(name) ? 'a' : name
        if (typeof tag === 'string' && /^[a-z]/.test(tag) && !excluded.has(tag)) {
          // An uneditable sibling still counts when deciding if a tag is unique.
          records.push({ name, component, ...describe(file, node, tag, component, comments, resolveModule) })
        }
      }
      for (const child of Object.values(node)) {
        if (Array.isArray(child)) for (const item of child) visit(item, component)
        else if (child?.type) visit(child, component)
      }
    }
    visit(program, '')
    return records
  } catch {
    // Syntax errors and unsupported dialects are common in working trees.
    return []
  }
}

export function jsxElements(file, text) {
  return scan(file, text).filter(item => item.editable).map(item => item.element)
}

// Keep unsupported expressions in the index as possible competing matches.
// A computed class on this route might equal a literal on a different route.
export function jsxCandidates(file, text) {
  return scan(file, text).map(({ element, editable, href, children, name }) =>
    ({ ...element, editable, href, children, link: name !== element.tag }))
}

function prior(current, now, old) {
  const scope = item => item.name === current.name && item.component === current.component
  const a = now.filter(scope), b = old.filter(scope)
  const unique = (items, test) => {
    const matches = items.filter(test)
    return matches.length === 1 ? matches[0] : null
  }
  const { id, testId, ariaLabel, text } = current.element
  if (id || testId) {
    const same = item => item.element.id === id && item.element.testId === testId
    return unique(a, same) === current && unique(b, same)
  }
  // Utility classes describe presentation, not identity. Reject conflicting
  // anchors, and never use a sibling's ordinal as evidence across commits.
  const matches = new Set()
  const moduleKey = item => {
    const css = item.element.cssModule
    return css && JSON.stringify([css.file, css.name])
  }
  for (const [value, read] of [
    [ariaLabel, item => item.element.ariaLabel], [text, item => item.element.text],
    [current.href, item => item.href], [current.key, item => item.key], [moduleKey(current), moduleKey],
  ]) {
    if (!value) continue
    const same = item => read(item) === value
    const match = unique(b, same)
    if (match && unique(a, same) === current) matches.add(match)
  }
  if (!matches.size && a.length === 1 && b.length === 1 &&
      current.href === b[0].href && current.key === b[0].key && ariaLabel === b[0].element.ariaLabel) matches.add(b[0])
  const [match] = matches
  if (matches.size === 1 && !match.element.id && !match.element.testId) return match
}

function pair(currentText, element, previousText) {
  if (!element || typeof previousText !== 'string') return []
  const now = scan(element.file, currentText)
  const current = now.find(item => item.element.start === element.start)
  if (!current?.editable) return []
  const previous = prior(current, now, previousText === currentText ? now : scan(element.file, previousText))
  return previous?.editable ? [current, previous] : []
}

export function matchesModule(currentText, element, previousText) {
  const [current, previous] = pair(currentText, element, previousText)
  const css = element?.cssModule
  return Boolean(css && [current, previous].every(record =>
    record?.element.cssModule?.file === css.file && record.element.cssModule.name === css.name))
}

export function jsxChange(currentText, element, previousText) {
  if (previousText === currentText) return null
  const [current, previous] = pair(currentText, element, previousText)
  if (!current || current.element.cssModule || previous.element.cssModule) return null
  if (current.plan || previous.plan) {
    const change = changeClasses(currentText, current.plan, previousText, previous.plan, element.renderedClass)
    if (!change) return null
    const source = compose(currentText, change.edits)
    const result = jsxElements(element.file, source).find(item => item.start === element.start)
    if (!result?.classOptions?.includes(change.value)) return null
    return { source, patch: { className: change.value } }
  }
  const patch = {}, edits = []
  for (const name of ['className', 'style']) {
    const value = previous.element[name]
    if (JSON.stringify(value) === JSON.stringify(current.element[name])) continue
    const attr = current.attrs.get(name)
    const before = previous.attrs.get(name)?.value
    if (before) {
      const raw = previousText.slice(before.start, before.end)
      edits.push(attr ? { start: attr.value.start, end: attr.value.end, after: raw } :
        { start: current.insert, end: current.insert, after: ' ' + name + '=' + raw })
    } else {
      const separator = /[\s/>]/.test(currentText[attr.end])
      const start = attr.start - Number(separator && currentText[attr.start - 1] === ' ')
      edits.push({ start, end: attr.end, after: '' })
    }
    patch[name] = value ?? {}
  }
  const text = previous.element.text
  if (text !== null && current.element.text !== null && text !== current.element.text) {
    const { start, end } = previous.content
    edits.push({ ...current.content, after: previousText.slice(start, end) })
    patch.text = text
  }
  if (!edits.length) return null
  const source = compose(currentText, edits)
  // A replacement must still parse as the same JSX element at this offset.
  const result = jsxElements(element.file, source).find(item => item.start === element.start)
  if (!result || result.tag !== element.tag || result.id !== element.id) return null
  return { source, patch }
}
