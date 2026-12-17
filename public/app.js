import { hitTest } from './selection.js'

const $ = selector => document.querySelector(selector)
const $$ = selector => [...document.querySelectorAll(selector)]
const token = location.hash.slice(1)
const landing = document.body.hasAttribute('data-landing')
const local = !landing && /^[a-f0-9]{64}$/.test(token)
const motion = matchMedia('(prefers-reduced-motion: reduce)')
const picks = new Set()
let model, sample, result, demo, frame, busy = false, pending = 0, view = 'after'
const canvas = $('#canvas')
const overlay = $('#targets')
const screen = $('#screen')

function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}

async function api(body) {
  const response = await fetch('/api', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error)
  return data
}

async function mascot() {
  const source = globalThis.frogitLogo ?? await (await fetch('./logo.svg')).text()
  const svg = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement
  $('#frog').replaceChildren(svg)
  const pupils = svg.querySelector('.pupils')
  window.addEventListener('pointermove', event => {
    if (motion.matches || event.pointerType === 'touch') return
    const rect = svg.getBoundingClientRect()
    const x = (event.clientX - rect.left - rect.width / 2) / 180
    const y = (event.clientY - rect.top - rect.height / 3) / 180
    const scale = 4 / Math.max(1, Math.hypot(x,y))
    pupils.setAttribute('transform', 'translate(' + x * scale + ' ' + y * scale + ')')
  }, { passive: true })
}

// Snap to the picked element and carry its numbered marker back to the frog.
function catchEdit(id, point) {
  if (landing) {
    const box = $('.box[data-id="' + id + '"]')
    if (!box || overlay.hidden) return
    const r = box.getBoundingClientRect()
    const at = point ?? { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    document.dispatchEvent(new CustomEvent('frog:catch', { detail: { id, at } }))
    return
  }
  const frog = $('#frog')
  const mouth = frog.getBoundingClientRect()
  const box = $('.box[data-id="' + id + '"]')
  if (motion.matches || mouth.bottom < 10 || !box || mouth.top > innerHeight) return
  const target = box.getBoundingClientRect()
  const startX = mouth.left + mouth.width / 2
  const startY = mouth.top + mouth.width * .59
  const dx = (point?.x ?? target.left + target.width / 2) - startX
  const dy = (point?.y ?? target.top + target.height / 2) - startY
  const tongue = $('#tongue')
  const tip = tongue.querySelector('circle')
  const paths = tongue.querySelectorAll('path')
  const marker = $('#caught')
  marker.textContent = id + 1
  const started = performance.now()
  cancelAnimationFrame(frame)
  tongue.style.display = 'block'
  frog.animate([{scale:'1'}, {scale:'1.04 .96'}, {scale:'1'}], {duration:340})
  function tick(now) {
    const t = Math.max(0, (now - started) / 460)
    const k = t < .4 ? 1 - (1 - t / .4) ** 2 : 1 - Math.max(0,(t - .5) / .5) ** 2
    if (t >= 1 || motion.matches) {
      tongue.style.display = 'none'
      marker.hidden = true
      return
    }
    const x = startX + dx * k
    const y = startY + dy * k
    const bend = Math.sin(k * Math.PI) * 26
    const path = 'M' + startX + ' ' + startY + ' Q' + ((startX + x) / 2 + bend) + ' ' + ((startY + y) / 2 + bend) + ' ' + x + ' ' + y
    for (const p of paths) p.setAttribute('d', path)
    tip.setAttribute('cx', x)
    tip.setAttribute('cy', y)
    marker.hidden = t < .42
    marker.style.transform = 'translate(' + (x - 12) + 'px,' + (y - 12) + 'px)'
    frame = requestAnimationFrame(tick)
  }
  tick(started)
}

function modal(title, ...items) {
  $('#title').textContent = title
  $('#content').replaceChildren(...items)
  $('#modal').showModal()
}
$('#how').onclick = () => {
  modal('Run Frogit locally', $('#run').content.cloneNode(true))
  for (const button of $$('.command button')) {
    const command = button.previousElementSibling
    button.setAttribute('aria-label', 'Copy ' + command.textContent)
    button.onclick = async () => {
      try {
        await navigator.clipboard.writeText(command.textContent)
        button.textContent = 'Copied'
      } catch {
        const range = document.createRange()
        range.selectNodeContents(command)
        const selection = window.getSelection()
        selection.removeAllRanges()
        selection.addRange(range)
        button.textContent = 'Selected'
      }
      setTimeout(() => { button.textContent = 'Copy' }, 2000)
    }
  }
}
$('#close').onclick = () => $('#modal').close()
$('#modal').onclick = e => {
  if (e.target !== $('#modal')) return
  const r = e.target.getBoundingClientRect()
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) e.target.close()
}

const names = landing ? ['Recap ticket', 'Headline', 'Browse button'] : ['Cart style', 'Album title', 'Add to cart button']
const nameOf = change => demo ? names[change.id] || change.label : change.label

function row(change, action, preview = false) {
  const button = el('button', 'row')
  const info = el('span')
  const label = nameOf(change)
  const location = change.file + ':' + change.line
  const subtitle = landing ? ['Coral pink', 'Off-white', 'Lime green'][change.id] : !change.pixels ? 'No visible change · ' + location :
    demo ? change.label.split(' · ')[0] + ' in ' + change.file : location
  info.append(el('span', 'label', label), el('span', 'source', subtitle))
  button.dataset.id = change.id
  button.title = change.label + ' · ' + location
  button.append(el('span', 'number', change.id + 1), info, el('span', 'tick'))
  button.onclick = action
  if (!preview) {
    button.onpointerenter = () => highlight([change.id])
    button.onpointerleave = () => highlight([])
    button.onfocus = button.onpointerenter
    button.onblur = button.onpointerleave
  }
  return button
}

function highlight(ids) {
  for (const node of $$('#rows .row,.box')) node.classList.toggle('hover', ids.includes(+node.dataset.id))
}

function boxes() {
  for (const change of model.changes) {
    // A font edit can split a single sample heading into several islands.
    const groups = change.boxes
    if (demo && groups.length > 1) {
      const x = Math.min(...groups.map(b => b.x)), y = Math.min(...groups.map(b => b.y))
      const w = Math.max(...groups.map(b => b.x + b.w)) - x
      const h = Math.max(...groups.map(b => b.y + b.h)) - y
      change.boxes = [{ x, y, w, h }]
    }
    change.boxes.forEach(({ x, y, w, h }, i) => {
      const box = el('div', 'box')
      box.dataset.id = change.id
      const pct = (value, size) => value / size * 100 + '%'
      Object.assign(box.style, {
        left: 'calc(' + pct(x, model.width) + ' - 3px)',
        top: 'calc(' + pct(y, model.height) + ' - 3px)',
        width: 'calc(' + pct(w, model.width) + ' + 6px)',
        height: 'calc(' + pct(h, model.height) + ' + 6px)',
      })
      if (i === 0) {
        const number = el('span', 'number', change.id + 1)
        if (x < 55) number.style.left = '14px'
        if (y < 55) number.style.top = '14px'
        box.append(number)
      }
      overlay.append(box)
    })
    $('#rows').append(row(change, () => toggle(change.id)))
  }
}

function hit(event) {
  const rect = canvas.getBoundingClientRect()
  const x = (event.clientX - rect.left) * model.width / rect.width
  const y = (event.clientY - rect.top) * model.height / rect.height
  const marker = event.target.closest('.number')
  if (marker) return [+marker.parentElement.dataset.id]
  return hitTest(model.changes, x, y, 3 * model.width / rect.width).choices
}
overlay.onpointermove = event => {
  const ids = hit(event)
  overlay.style.cursor = ids.length ? 'pointer' : 'default'
  highlight(ids)
}
overlay.onpointerleave = () => highlight([])
overlay.onclick = event => {
  if (busy || model.kept) return
  const ids = hit(event)
  const point = { x: event.clientX, y: event.clientY }
  if (ids.length === 1) return toggle(ids[0], point)
  if (ids.length > 1) {
    const options = ids.map(id => {
      const option = row(model.changes[id], () => {
        $('#modal').close()
        toggle(id, point)
      }, true)
      option.classList.toggle('picked', picks.has(id))
      option.setAttribute('aria-pressed', picks.has(id))
      return option
    })
    modal('Which edit?', el('p', '', 'These edits affect the same area. Choose one to toggle.'), ...options)
  }
}

function display(mode) {
  view = mode
  for (const tab of $$('[data-view]')) {
    tab.setAttribute('aria-pressed', tab.dataset.view === view)
    tab.disabled = tab.dataset.view === 'pick' && !result
  }
  screen.src = view === 'pick' ? result.image ?? model.after : model[view]
  screen.alt = model.page + ' · ' + $('[aria-pressed="true"][data-view]').textContent
  overlay.hidden = Boolean(model.kept) || view === 'before' || (!demo && view === 'pick')
  if (!demo) {
    $('#lead').textContent = model.readOnly || (model.kept ?
      'Your picks are in your project. Undo brings back the edits you set aside.' :
      'Select edits to preview them. Keep selected saves your picks and backs up the rest.')
  }
  overlay.classList.toggle('selected-view', view === 'pick')
}
for (const tab of $$('[data-view]')) tab.onclick = () => display(tab.dataset.view)

function toggle(id, point) {
  if (busy || model.kept) return
  if (picks.has(id)) picks.delete(id)
  else {
    picks.add(id)
    catchEdit(id, point)
  }
  update()
}

$('#reset').onclick = () => {
  if (picks.size) picks.clear()
  else for (const c of model.changes) picks.add(c.id)
  update()
}

const edits = n => n + (n === 1 ? ' edit' : ' edits')

function controls() {
  const saved = Boolean(model.kept)
  const locked = busy || saved
  $('.workspace').classList.toggle('saved', saved)
  $('.patchhead h2').textContent = saved ? demo ? 'Kept in demo' : 'Saved to files' : 'Your edits'
  $('#reset').hidden = saved
  $('#reset').disabled = busy
  for (const row of $$('#rows .row')) row.disabled = locked
  $('#keep').hidden = saved || Boolean(model.readOnly)
  $('#keep').disabled = locked || !result || Boolean(model.readOnly)
  $('#keep').textContent = busy && !saved ? 'Saving…' : 'Keep selected'
  $('#undo').hidden = !saved
  $('#undo').disabled = !saved || busy
  $('#undo').textContent = busy && saved ? 'Restoring…' : 'Undo'
  $('#backup').hidden = !model.kept?.backup
  $('#view').disabled = $('#download').disabled = busy || !result
  $('[data-view="pick"]').textContent = saved ? 'Kept' : 'Your pick'
}

function showKept() {
  controls()
  if (result) display('pick')
  const status = $('#status')
  status.className = 'ok'
  const n = model.kept.ids.length
  if (demo) {
    const what = n === 1 ? nameOf(model.changes[model.kept.ids[0]]) : edits(n)
    status.textContent = 'Kept ' + what + ' in the demo. Undo brings back all edits.'
  } else {
    status.textContent = 'Saved ' + edits(n) + '. Undo restores all reviewed files during this session.'
  }
}

async function save(action) {
  const undo = action === 'undo'
  if (busy || Boolean(model.kept) !== undo || (!undo && (!result || model.readOnly))) return
  const ids = [...picks].sort((a, b) => a - b)
  busy = true
  pending++
  controls()
  const status = $('#status')
  status.className = ''
  status.textContent = undo ? 'Restoring all edits…' : 'Backing up your files…'
  try {
    if (demo) model.kept = undo ? null : { ids }
    else {
      const body = { action, version: model.version }
      if (!undo) body.ids = ids
      const state = await api(body)
      model.version = state.version
      model.kept = state.kept
    }
    busy = false
    if (undo) {
      picks.clear()
      await update()
      status.className = 'ok'
      status.textContent = 'All edits restored. Pick again to try another combination.'
      $('#rows .row')?.focus({ preventScroll: true })
    } else {
      showKept()
      $('#undo').focus({ preventScroll: true })
    }
  } catch (error) {
    busy = false
    controls()
    status.className = 'error'
    status.textContent = error instanceof TypeError ?
      'Connection lost. Check your files and reload before trying again.' : error.message
  }
}

$('#keep').onclick = () => save('keep')
$('#undo').onclick = () => save('undo')
$('#backup').onclick = () => modal('Your backup',
  el('p', '', 'Frogit saved a copy of each reviewed file before writing your picks. These copies stay on this computer when you close Frogit.'),
  el('pre', '', model.kept.backup),
  el('p', '', 'Use Undo during this session, or copy individual files back from this folder later. Check for newer work first.'))

async function update() {
  const version = ++pending
  const ids = [...picks].sort((a,b) => a - b)
  $('#reset').textContent = picks.size ? 'Clear' : 'Select all'
  for (const item of $$('.box,#rows .row')) {
    const picked = picks.has(+item.dataset.id)
    item.classList.toggle('picked', picked)
    if (item.tagName === 'BUTTON') item.setAttribute('aria-pressed', picked)
  }
  const status = $('#status')
  result = null
  controls()
  status.className = ''
  display('after')
  if (!ids.length) {
    status.textContent = model.changes.some(c => c.pixels) ? 'Pick a numbered change on the page.' : 'No visible differences in this viewport. Select a source edit to inspect it.'
    return
  }
  status.textContent = 'Checking your selection…'
  try {
    const data = local ? await api({ action: 'preview', ids }) : sample.previews[ids.join(',')]
    if (version !== pending) return
    if (!data?.patch) throw new Error('No patch is available. Try another selection.')
    result = data
    controls()
    if (view === 'after') display('pick')
    else display(view)
    if (model.kept) return showKept()
    const rest = model.changes.length - ids.length
    const count = new Set(model.changes.filter(c => !picks.has(c.id)).map(c => c.file)).size
    const warning = data.unexpected ? 'Other pixels changed too. ' : !data.pixels ? 'No visible change here. ' : ''
    status.className = warning ? '' : 'ok'
    const action = !rest ? 'All edits selected.' : demo ?
      'Keep ' + edits(ids.length) + ' and set aside ' + rest + ' in the demo.' :
      'This sets aside ' + edits(rest) + ' in ' + count + (count === 1 ? ' file.' : ' files.') + ' Backup included.'
    status.textContent = warning + (model.readOnly ? 'Patch ready to download.' : action)
  } catch (error) {
    if (version === pending) status.textContent = error instanceof TypeError ? 'Session unavailable. Start Frogit again.' : error.message
  }
}

function patchView(patch) {
  const code = el('pre', 'diff')
  for (const line of patch.trimEnd().split('\n')) {
    const kind = line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : ''
    code.append(el('span', kind, line || ' '))
  }
  return code
}

$('#view').onclick = () => {
  const code = patchView(result.patch)
  const note = demo ? 'Apply this patch from the root of a clean Frogit checkout.' :
    'Use a clean checkout of ' + model.revision.slice(0, 12) + '. Use Keep selected in a writable review to save directly.'
  const example = landing ? 'learnathon' : 'shop'
  const command = 'git apply --check ' + (demo ? '--directory=examples/' + example + ' ' : '') + 'frogit.patch'
  modal('Your patch', code, el('p', '', note + ' Check the downloaded file first.'), el('pre', '', command), el('p', '', 'Remove --check to apply it.'))
}
$('#download').onclick = () => {
  const a = el('a')
  a.download = 'frogit.patch'
  a.href = URL.createObjectURL(new Blob([result.patch], { type: 'text/plain' }))
  document.body.append(a)
  a.click()
  a.remove()
  const status = $('#status')
  const message = status.textContent
  const version = pending
  if (message !== 'Downloading frogit.patch…') {
    status.textContent = 'Downloading frogit.patch…'
    setTimeout(() => {
      if (pending === version) status.textContent = message
    }, 2200)
  }
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}

async function expandPreviews(sample) {
  const base = new Image()
  base.src = sample.targets ? sample.after : sample.model.before
  await base.decode()
  const sheet = el('canvas')
  sheet.width = base.naturalWidth
  sheet.height = base.naturalHeight
  const context = sheet.getContext('2d')
  async function expand(url) {
    const layer = new Image()
    layer.src = url
    await layer.decode()
    context.drawImage(base, 0, 0)
    context.drawImage(layer, 0, 0)
    return sheet.toDataURL()
  }
  if (sample.targets) {
    for (const target of sample.targets) {
      for (const item of target.versions) if (item.image) item.image = await expand(item.image)
    }
    return
  }
  sample.model.after = await expand(sample.model.after)
  for (const item of Object.values(sample.previews)) {
    if (item.image) item.image = await expand(item.image)
  }
}

async function init() {
  if (local) model = await api({ action: 'model' })
  else if (landing) {
    model = await (await fetch('./versions.json')).json()
    if (model.layers) await expandPreviews(model)
  } else {
    sample = globalThis.frogitSample ?? await (await fetch('./sample.json')).json()
    if (sample.layers) await expandPreviews(sample)
    model = sample.model
  }
  if (model.targets) {
    const { showHistory } = await import('./versions.js')
    return showHistory({ model, api, landing, el, modal, catchEdit, patchView })
  }
  demo = model.revision === 'sample'
  $('#story').hidden = !demo
  $('#file').textContent = landing ? model.name : model.page
  $('#project').textContent = landing ? 'Static UIUC Learnathon example · learnathon.css' : demo ? 'Record shop demo · shop.css' : model.name + ' · ' + model.page + ' · ' + model.revision.slice(0, 7)
  const details = [model.width + ' × ' + model.height, 'Static HTML + CSS']
  if (model.blocked) details.push(model.blocked + ' unavailable resources')
  if (model.skipped) details.push(model.skipped + ' modified files skipped')
  $('#detail').textContent = details.join('  ·  ')
  if (demo && !landing) $('#lead').textContent = 'Pick the orange button, then try Keep selected and Undo. This demo only changes the preview.'
  if (model.kept) for (const id of model.kept.ids) picks.add(id)
  screen.width = model.width
  screen.height = model.height
  canvas.style.maxWidth = Math.floor(850 * model.width / model.height) + 'px'
  boxes()
  await update()
  await screen.decode()
  $('#loading').hidden = true
  $('.workspace').hidden = false

}
if (!landing) mascot().catch(() => { $('#frog').append($('.brand img').cloneNode()) })
init().catch(() => {
  $('#loading').textContent = local || location.hostname === '127.0.0.1' ?
    'Could not load this session. Open the full link from the terminal or run Frogit again.' :
    'Could not load the demo. Reload the page or try running Frogit locally.'
})
