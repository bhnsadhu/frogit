import { splitChanges, compose } from './changes.js'
import { analyze, compare } from './vision.js'
import { patchFor, verify } from './project.js'
import { renderer } from './render.js'

const image = buffer => 'data:image/png;base64,' + buffer.toString('base64')

export async function review(browser, source, options = {}) {
  const { width = 1200, height = 800, progress = () => {} } = options
  if (![width, height].every(v => Number.isInteger(v) && v >= 240 && v <= 2048) || width * height > 2600000) {
    throw new Error('Choose dimensions from 240 to 2048 pixels, up to 2.6 megapixels in total.')
  }
  const { draw, blocked } = renderer(browser, source, { width, height })
  const groups = new Map()
  const changes = []
  for (const [file, { before, after }] of source.edits) {
    const parts = splitChanges(file, before, after)
    if (compose(before, parts) !== after) throw new Error('Cannot separate the edits in ' + file)
    const group = parts.map(part => {
      const id = changes.length
      changes.push({ id, file, label: part.label, line: before.slice(0, part.start).split('\n').length })
      return { id, part }
    })
    groups.set(file, group)
  }
  if (changes.length > 32) throw new Error('This comparison has more than 32 edits. Choose a smaller change set.')
  const contents = ids => {
    const files = new Map()
    for (const [file, group] of groups) {
      const selected = group.filter(c => ids.includes(c.id)).map(c => c.part)
      files.set(file, compose(source.edits.get(file).before, selected))
    }
    return files
  }
  const all = changes.map(c => c.id)
  let done = 0
  async function render(ids) {
    const png = await draw(contents(ids))
    progress(++done, changes.length + 3)
    return png
  }
  const [original, proposed, repeat] = await Promise.all([render([]), render(all), render(all)])
  const without = []
  for (let i = 0; i < all.length; i += 3) {
    without.push(...await Promise.all(all.slice(i, i + 3).map(id => render(all.filter(n => n !== id)))))
  }
  const maps = analyze(original, proposed, without, repeat)
  changes.forEach((change, i) => Object.assign(change, maps[i]))
  const model = { name: source.name, revision: source.revision, page: source.page,
    width, height, before: image(original), after: image(proposed), changes,
    blocked: blocked.size, skipped: source.skipped }
  async function checked(ids) {
    if (!ids.length || ids.some(id => !all.includes(id)) || new Set(ids).size !== ids.length) {
      throw new Error('Choose one or more unique edits.')
    }
    const files = contents(ids)
    const patch = patchFor(source.edits, files)
    await verify(source.edits, files, patch)
    return { files, patch }
  }
  async function preview(ids) {
    const { files, patch } = await checked(ids)
    const selected = ids.length === all.length ? proposed :
      ids.length === all.length - 1 ? without[all.find(id => !ids.includes(id))] : await draw(files)
    return { image: image(selected), patch, ...compare(original, proposed, selected, repeat) }
  }
  if (!source.writer) return { model, preview }
  if (source.writer.reason) {
    model.readOnly = source.writer.reason
    return { model, preview }
  }
  // Only edit IDs cross the API. Recompose from the original snapshot and
  // verify again at save time, regardless of the last preview in any tab.
  model.version = 0
  async function keep(ids) {
    const { files } = await checked(ids)
    const backup = await source.writer.keep(files)
    model.kept = { ids, backup }
    return { kept: model.kept, version: ++model.version }
  }
  async function undo() {
    await source.writer.undo(model.kept?.backup)
    model.kept = null
    return { kept: null, version: ++model.version }
  }
  return { model, preview, keep, undo }
}
