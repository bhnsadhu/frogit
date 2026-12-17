// The sample shows the CSS behind each target. Selecting a rule in the editor
// uses the same history as tapping that element on the phone.
function sampleSource(workspace, model, el, select) {
  const editor = el('div', 'sample-editor')
  const bar = el('div', 'source-bar')
  const toggle = el('button', 'code-toggle', 'Show code')
  toggle.setAttribute('aria-controls', 'sample-code')
  toggle.setAttribute('aria-expanded', 'false')
  toggle.onclick = () => {
    const open = toggle.getAttribute('aria-expanded') === 'false'
    toggle.setAttribute('aria-expanded', open)
    toggle.textContent = open ? 'Hide code' : 'Show code'
  }
  const name = el('span', 'source-file', model.page)
  bar.append(name, toggle)
  const code = el('div', 'source-lines')
  code.id = 'sample-code'
  code.setAttribute('role', 'group')
  code.setAttribute('aria-label', 'Choose a CSS rule')
  const blocks = model.targets.map(({ name }, index) => {
    const block = el('button', 'source-rule')
    block.setAttribute('aria-label', 'Show styles for ' + name)
    block.onclick = () => select(index)
    if (index) code.append('\n')
    code.append(block)
    return block
  })
  editor.append(bar, code)
  workspace.prepend(editor)

  return (active, item, locked) => {
    let line = 1
    for (const [index, block] of blocks.entries()) {
      const current = model.targets[index].versions[0].css
      const css = index === active && item ? item.css : current
      const original = current.split('\n')
      block.setAttribute('aria-pressed', index === active)
      block.disabled = locked
      block.replaceChildren()
      for (const [i, text] of css.split('\n').entries()) {
        const row = el('span', 'source-line')
        row.dataset.line = line++
        if (text !== original[i]) row.classList.add('changed')
        const colon = text.indexOf(':')
        if (colon > 0) {
          row.append(el('span', 'property', text.slice(0, colon)), ':',
            el('span', 'value', text.slice(colon + 1, -1)), ';')
        } else if (text.startsWith('.')) {
          row.append(el('span', 'selector', text.slice(0, -1)), '{')
        } else row.textContent = text
        block.append(row, '\n')
      }
      line++
    }
  }
}

// The preview is a screenshot. The controls above it use the element bounds
// measured by Chromium, so clicking a link in a project never navigates away.
export async function showHistory({ model, api, landing, el, modal, catchEdit, patchView }) {
  const $ = selector => document.querySelector(selector)
  const sample = model.revision === 'sample'
  const { width, height, targets } = model
  const workspace = $('.workspace')
  const screen = $('#screen')
  const overlay = $('#targets')
  const title = $('.file span')
  const aside = workspace.querySelector('aside')
  const state = el('span', 'comparison', 'Current page')
  const picker = el('select', 'element-menu')
  picker.setAttribute('aria-label', 'Choose an element')
  const count = el('span', 'version-count')
  const header = el('div', 'element-head')
  header.append(picker, count)
  const list = el('div', 'version-list')
  list.id = 'versions'
  list.setAttribute('role', 'group')
  list.setAttribute('aria-label', 'Element versions')
  const actions = el('div', 'actions')
  const status = el('p')
  status.id = 'status'
  status.setAttribute('role', 'status')
  const restore = el('button', 'primary', 'Use this version')
  restore.id = 'restore'
  const inspect = el('button', 'minor', 'View changes')
  inspect.hidden = true
  const undo = el('button', 'primary', 'Undo')
  undo.id = 'undo'
  const backup = el('button', 'minor', 'Show backup location')
  backup.id = 'backup'
  const restart = el('button', 'minor', 'Pick another element')
  restart.id = 'another'
  restart.title = 'Start a fresh review with your saved files. The backup stays on disk.'
  actions.append(status, restore, inspect, undo, backup, restart)
  aside.replaceChildren(header, list, actions)
  $('.tabs').replaceWith(state)
  workspace.classList.add('history')
  workspace.setAttribute('aria-label', 'Element history')
  workspace.classList.toggle('practice', sample)
  overlay.removeAttribute('aria-hidden')
  overlay.onclick = overlay.onpointermove = overlay.onpointerleave = null
  title.textContent = sample ? model.name + ' / Home' : model.page
  screen.width = width
  screen.height = height
  screen.src = model.after
  screen.alt = title.textContent + ' current page'
  await screen.decode()
  $('#project').textContent = sample ? 'Pace · Sample running app' : model.name + ' · ' + model.revision.slice(0, 7)
  $('#detail').textContent = sample ? 'Demo only · Your files stay untouched' :
    model.commits + (model.commits === 1 ? ' commit searched' : ' commits searched') +
    (model.blocked ? ' · ' + model.blocked + (model.blocked === 1 ? ' unavailable resource' : ' unavailable resources') : '')
  if (!landing) {
    $('h1').textContent = 'Pick an element. See its past.'
    $('#lead').textContent = sample ? 'Pick a part of Pace’s home screen and try an earlier design. Watch the CSS change with it.' :
      model.react ? 'Click an element in the snapshot or pick one from the list. Shared styles can affect other pages.' :
      'Click part of the page to see earlier versions. Preview a look before saving it to your files.'
    $('#story').hidden = true
  }

  const showSource = sample && sampleSource(workspace, model, el, open)
  const hits = []
  let active = -1, versions = [], choice = 0, generation = 0, writing = false
  const option = el('option', '', 'Choose an element')
  option.value = '-1'
  option.disabled = true
  picker.append(option)
  function position(node, box) {
    node.style.left = box.x / width * 100 + '%'
    node.style.top = box.y / height * 100 + '%'
    node.style.width = box.w / width * 100 + '%'
    node.style.height = box.h / height * 100 + '%'
  }
  for (const [i, target] of targets.entries()) {
    const label = target.tag ? target.tag + ' · ' + target.name : target.name
    const concise = target.identifier && target.name.length > 16 ? target.tag + ' · ' + target.identifier : label
    const item = el('option', '', concise)
    item.value = i
    picker.append(item)
    const hit = el('button', 'history-target box')
    hit.dataset.id = i
    hit.setAttribute('aria-label', 'See versions of ' + label)
    hit.title = label
    if (sample) hit.append(el('span', 'number', i + 1))
    position(hit, target.box)
    hit.onclick = event => {
      if (writing || model.kept) return
      catchEdit(i, event.detail ? { x: event.clientX, y: event.clientY } : undefined)
      open(i)
    }
    hits.push(hit)
    overlay.append(hit)
  }
  picker.onchange = () => open(Number(picker.value))

  // Crop the actual rendered alternative, including a little room for shadows.
  async function thumbnail(canvas, src, box) {
    const img = new Image()
    img.src = src
    await img.decode()
    const pad = Math.max(8, Math.min(box.w * .06, box.h * .28))
    const x = Math.max(0, box.x - pad), y = Math.max(0, box.y - pad)
    const w = Math.min(width, box.x + box.w + pad) - x
    const h = Math.min(height, box.y + box.h + pad) - y
    if (w < 1 || h < 1) return
    canvas.width = 360
    canvas.height = 156
    const scale = Math.min(canvas.width / w, canvas.height / h)
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, x, y, w, h, (canvas.width - w * scale) / 2, (canvas.height - h * scale) / 2, w * scale, h * scale)
  }
  function lock() {
    const kept = Boolean(model.kept)
    restore.hidden = kept
    restore.disabled = writing || !choice
    inspect.hidden = kept || !choice
    inspect.disabled = writing
    undo.hidden = !kept
    undo.disabled = writing
    backup.hidden = !model.kept?.backup
    restart.hidden = !kept || !model.canRestart
    restart.disabled = writing
    picker.disabled = writing || kept || !targets.length
    overlay.hidden = kept
    for (const item of [...list.children, ...hits]) item.disabled = writing || kept
  }
  function choose(i) {
    choice = i
    const item = versions[i]
    if (landing && sample && item) {
      const name = targets[active].name
      $('#lead').textContent = model.kept
        ? `You applied “${item.title}” to “${name}” in the demo. Choose Undo to try another design.`
        : choice
          ? `You’re previewing “${item.title}” for “${name}”. Choose View changes to see the CSS diff.`
          : `You’re building Pace, a running app. Pick an earlier design for “${name}” and watch the CSS change.`
    }
    screen.src = item?.image || model.after
    state.textContent = model.kept ? sample ? 'Applied in demo' : 'Saved to files' : choice ? 'Preview' : sample ? 'Current' : 'Current page'
    if (sample) {
      showSource(active, item, Boolean(model.kept))
      for (const [n, hit] of hits.entries()) {
        hit.style.borderRadius = n === active && item ? item.radius : targets[n].versions[0].radius
      }
    }
    screen.alt = title.textContent + ' · ' + state.textContent + (item ? ' · ' + item.title : '')
    for (const [n, button] of [...list.children].entries()) button.setAttribute('aria-pressed', n === i)
    if (active >= 0) position(hits[active], item?.box ?? targets[active].box)
    status.className = ''
    if (model.kept) {
      status.className = 'ok'
      status.textContent = sample ? 'Applied in the demo. Undo to try another.' : 'Saved. Undo is available until you pick another element.'
    } else if (!item) status.textContent = targets.length ? 'Click an element to see its versions.' :
      model.react ? 'No unique JSX match. Check the local route and try --page with a tracked component file.' :
      'No elements found in this view. Try a different page or viewport.'
    else if (versions.length === 1) status.textContent = 'No earlier look matched this element. Try another element or a longer history.'
    else if (!choice) status.textContent = 'Choose a past version to preview it here.'
    else if (sample) {
      const changes = item.patch.split('\n').filter(line => line.startsWith('+') && !line.startsWith('+++')).length
      status.textContent = changes + (changes === 1 ? ' line changed in ' : ' lines changed in ') + model.page
    }
    else status.textContent =
      model.react ? 'Saves to ' + item.files.join(', ') + ' after making a backup.' :
      'Updates matching styles and text. A backup is saved first.'
    if (!model.kept && item?.missing?.length) {
      status.className = 'error'
      status.textContent += ' No matching CSS found for ' + item.missing.join(', ') + '. These classes may have no effect.'
    }
    lock()
  }
  function failed(error) {
    lock()
    status.className = 'error'
    status.textContent = error instanceof TypeError ? 'Connection lost. Check your files and reopen Frogit.' : error.message
  }
  async function open(i) {
    if (writing || !targets[i] || (model.kept && !sample && i !== model.kept.target)) return
    const request = ++generation
    if (sample) model.kept = null
    if (active >= 0) position(hits[active], targets[active].box)
    active = i
    if (model.react) {
      title.textContent = targets[i].file + ':' + targets[i].line
      title.title = title.textContent
    }
    picker.value = i
    for (const [n, hit] of hits.entries()) hit.setAttribute('aria-pressed', n === i)
    versions = []
    count.textContent = ''
    list.replaceChildren()
    choose(0)
    status.textContent = 'Looking through Git history…'
    try {
      const target = targets[i]
      const response = sample ? target : await api({ action: 'versions', target: i })
      if (generation !== request) return
      versions = response.versions
      count.textContent = versions.length + (versions.length === 1 ? ' version' : ' versions')
      for (const [n, item] of versions.entries()) {
        const button = el('button', 'version')
        button.dataset.choice = n
        const canvas = el('canvas', 'version-image')
        canvas.setAttribute('aria-hidden', 'true')
        const info = el('span', 'version-info')
        const label = n ? item.title : sample ? item.title : 'Working copy'
        const subtitle = !n ? 'Current' : sample ? 'Version ' + (versions.length - n) :
          item.revision.slice(0, 7) + ' · ' + item.date.slice(0, 10)
        info.append(el('span', 'label', label), el('span', 'source', subtitle))
        button.append(canvas, info, el('span', 'version-dot'))
        button.title = label + ' · ' + subtitle
        button.onclick = () => choose(n)
        list.append(button)
        thumbnail(canvas, item.image || model.after, item.box ?? target.box).catch(() => canvas.hidden = true)
      }
      choose(model.kept ? Math.max(0, versions.findIndex(item => item.id === model.kept.choice)) : 0)
    } catch (error) {
      if (generation === request) failed(error)
    }
  }
  async function save(revert) {
    if (writing || Boolean(model.kept) !== revert || (!revert && !choice)) return
    writing = true
    lock()
    status.textContent = revert ? 'Restoring…' : 'Saving…'
    try {
      if (sample) model.kept = revert ? null : { target: active }
      else {
        const body = revert ? { action: 'undo' } : { action: 'restore', target: active, choice: versions[choice].id }
        const saved = await api({ ...body, version: model.version })
        Object.assign(model, saved)
      }
      writing = false
      choose(revert ? 0 : choice)
      if (revert) status.textContent = 'Restored the previous version.'
      const focus = revert ? list.firstElementChild : undo
      focus?.focus({ preventScroll: true })
    } catch (error) {
      writing = false
      failed(error)
    }
  }
  restore.onclick = () => save(false)
  inspect.onclick = async () => {
    if (writing || model.kept || !choice) return
    writing = true
    lock()
    try {
      const { patch } = sample ? versions[choice] :
        await api({ action: 'diff', target: active, choice: versions[choice].id, version: model.version })
      modal(sample ? 'Changes to ' + model.page : 'Changes to save', patchView(patch))
    } catch (error) {
      failed(error)
    } finally {
      writing = false
      lock()
    }
  }
  undo.onclick = () => save(true)
  restart.onclick = async () => {
    writing = true
    lock()
    status.textContent = 'Opening the updated page…'
    try {
      await api({ action: 'restart', version: model.version })
      location.reload()
    } catch (error) {
      writing = false
      failed(error)
    }
  }
  backup.onclick = () => modal('Your backup',
    el('p', '', 'The files from before your save are here. These copies stay on this computer when the session ends.'),
    el('pre', '', model.kept.backup))
  if (!sample && !model.kept) {
    picker.value = option.value
    for (const [i, target] of targets.entries()) {
      const pick = el('button', 'element-item', target.name)
      pick.append(el('span', 'source', target.tag))
      pick.onclick = () => open(i)
      list.append(pick)
    }
    choose(0)
    for (const button of list.children) button.removeAttribute('aria-pressed')
  } else await open(model.kept?.target ?? 2)
  $('#loading').hidden = true
  workspace.hidden = false
  if (landing) {
    document.addEventListener('frog:select', event => open(event.detail))
    document.dispatchEvent(new Event('frog:ready'))
  }
}
