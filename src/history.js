import { createHash } from 'node:crypto'
import { renderer } from './render.js'
import { patchFor, verify } from './project.js'
import { restoreElement } from './element-source.js'
import { WorkspaceError } from './workspace.js'

const image = png => 'data:image/png;base64,' + png.toString('base64')
const hash = value => createHash('sha256').update(value).digest('hex')

// Executed by the inspector in an isolated, script-disabled page. Only selectors
// with one live match can contribute a rule to a restore.
function inspectPage() {
  const unique = new Map()
  const seen = new Set()
  function scan(sheet) {
    if (!sheet || seen.has(sheet)) return
    seen.add(sheet)
    for (const rule of sheet.cssRules ?? []) {
      if (rule.styleSheet) scan(rule.styleSheet)
      if (rule.cssRules) scan(rule)
      if (!rule.selectorText) continue
      const text = rule.selectorText
      const selectors = /[([\\]/.test(text) ? [text] : text.split(',')
      for (const selector of selectors) {
        if (/::|:has\(|:is\(|:not\(|:where\(/i.test(selector)) continue
        let matches
        try { matches = document.querySelectorAll(selector) } catch { continue }
        if (matches.length !== 1) continue
        const element = matches[0]
        if (!unique.has(element)) unique.set(element, new Set())
        unique.get(element).add(selector.trim())
      }
    }
  }
  for (const sheet of document.styleSheets) {
    try { scan(sheet) } catch { /* Skip unavailable or cross-origin stylesheets. */ }
  }
  const counts = new Map()
  const targets = []
  for (const element of document.querySelectorAll('*')) {
    const tag = element.localName
    const index = counts.get(tag) ?? 0
    counts.set(tag, index + 1)
    if (!(element instanceof HTMLElement || tag === 'text') || /^(html|body|head|style|script|link|template)$/.test(tag)) continue
    const rect = element.getBoundingClientRect()
    if (rect.width < 4 || rect.height < 4 || rect.x >= innerWidth || rect.y >= innerHeight ||
        rect.right <= 0 || rect.bottom <= 0 || getComputedStyle(element).visibility !== 'visible') continue
    const selectors = [...(unique.get(element) ?? [])]
    const simple = !element.children.length && element.textContent.trim()
    if (!selectors.length && !element.hasAttribute('style') && !simple && !element.id) continue
    if (!selectors.length && !element.id && !element.classList.length && document.getElementsByTagName(tag).length > 1) continue
    const key = { tag, id: element.id, classes: [...element.classList], index }
    const label = element.getAttribute('aria-label') || element.innerText?.trim() || element.textContent.trim()
    const name = (label.replace(/\s+/g, ' ').slice(0, 44) || element.id || key.classes[0] || tag)
    const box = { x: rect.x, y: rect.y, w: rect.width, h: rect.height }
    targets.push({ name, key, selectors, box })
  }
  return targets
}

async function staticPage(browser, source, { width, height }) {
  const { page } = source
  const html = await source.working(page)
  if (html === null) throw new Error('Choose a tracked, readable HTML page.')
  const current = new Map([[page, html]])
  const view = renderer(browser, { page, async asset(file) {
    if (!/\.css$/i.test(file)) return source.asset(file)
    const text = await source.working(file)
    if (text !== null) current.set(file, text)
    return text
  } }, { width, height })
  let elements
  const now = await view.draw(current, async tab => { elements = await tab.evaluate(inspectPage) })
  const snapshots = new Map()
  async function past(entry) {
    if (snapshots.has(entry.revision)) return snapshots.get(entry.revision)
    const result = new Map()
    for (const name of current.keys()) {
      const text = await entry.read(name)
      if (text != null) result.set(name, text)
    }
    if (snapshots.size >= 20) snapshots.delete(snapshots.keys().next().value)
    snapshots.set(entry.revision, result)
    return result
  }
  async function candidate({ selectors, key }, entry) {
    const previous = await past(entry)
    if (!previous.has(page)) return
    const result = restoreElement({ current, previous, page, selectors, key })
    const files = new Map([...result].filter(([file, text]) => current.get(file) !== text))
    async function preview() {
      let bounds
      const png = await view.draw(result, async tab => {
        bounds = await tab.evaluate(({ tag, index }) => {
          const rect = document.getElementsByTagName(tag)[index]?.getBoundingClientRect()
          return rect && { x: rect.x, y: rect.y, w: rect.width, h: rect.height }
        }, key)
      })
      return { png, bounds }
    }
    return { files, preview }
  }
  const targets = elements.map(({ name, key, box }) => ({
    name, tag: key.tag, box, identifier: key.id || key.classes[0],
  }))
  return { now, current, elements, targets, candidate, page, blocked: view.blocked.size }
}

// Both renderers propose source edits. Only the server keeps the actual files,
// and both paths use the same patch, backup, concurrency and Undo checks.
export async function historyReview(browser, source, { width = 1200, height = 800 } = {}) {
  const { timeline } = source
  const prepare = source.url ? (await import('./react.js')).reactPage : staticPage
  const { now, current, elements, targets, candidate, page, blocked } = await prepare(browser, source, { width, height })
  const model = { name: source.name, page, revision: source.revision, width, height, targets,
    after: image(now), commits: timeline.length, blocked, version: 0 }
  if (source.url) model.react = true
  let last, saved
  async function versions(target) {
    if (!elements[target]) throw new WorkspaceError('Select a visible element.')
    if (last?.target === target) return last.response
    const { box } = elements[target]
    const choices = new Map()
    const items = [{ title: 'Current', box, image: null }]
    const visual = new Set([hash(now)])
    // Two revisions can share a broken parent layout but have different
    // child styles. Cache the outcome of the first attempt, not its retry.
    const seen = new Map()
    async function render(change) {
      if (!change?.files.size) return
      const { files, preview, retry } = change
      const id = hash(JSON.stringify([...files]))
      if (!seen.has(id)) {
        const result = await preview()
        seen.set(id, Boolean(result.bounds))
        if (result.bounds) return { ...result, id, files }
      }
      if (!seen.get(id) && retry) return render(retry())
    }
    for (const entry of timeline) {
      const shot = await render(await candidate(elements[target], entry))
      if (!shot) continue
      const { id, files, png, bounds, missing } = shot
      const signature = hash(png)
      if (visual.has(signature) || !bounds.w || !bounds.h) continue
      visual.add(signature)
      choices.set(id, files)
      items.push({ id, title: entry.subject || entry.revision.slice(0, 7), revision: entry.revision,
        date: entry.date, box: bounds, image: image(png), files: [...files.keys()],
        ...(missing?.length ? { missing } : {}) })
    }
    const response = { versions: items }
    last = { target, choices, response }
    return response
  }
  function selection(target, choice) {
    if (saved) throw new WorkspaceError('Undo the previous save before restoring another version.')
    if (last?.target !== target || !last.choices.has(choice)) {
      throw new WorkspaceError('Open the versions for this element again before saving.')
    }
    const files = last.choices.get(choice)
    const base = new Map([...files.keys()].map(name => [name, { before: current.get(name) }]))
    return { base, files, patch: patchFor(base, files) }
  }
  function diff(target, choice) {
    return { patch: selection(target, choice).patch }
  }
  async function restore(target, choice) {
    const { base, files, patch } = selection(target, choice)
    await verify(base, files, patch)
    const writer = await source.writerFor(files.keys(), targets[target].file)
    if (writer.reason) throw new WorkspaceError(writer.reason)
    const backup = await writer.keep(files)
    saved = writer
    model.kept = { target, choice, backup }
    return { kept: model.kept, version: ++model.version }
  }
  async function undo() {
    if (!saved) throw new WorkspaceError('There is no saved version to undo.')
    await saved.undo(model.kept.backup)
    saved = null
    model.kept = null
    return { kept: null, version: ++model.version }
  }
  return { model, versions, diff, restore, undo }
}
