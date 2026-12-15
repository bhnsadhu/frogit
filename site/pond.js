const $ = selector => document.querySelector(selector)
const $$ = selector => [...document.querySelectorAll(selector)]
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const fine = matchMedia('(hover: hover) and (pointer: fine)')
const hero = $('.big')
const mini = $('.mini')
const pond = $('.pond')
const surface = $('#lick')
const context = surface.getContext('2d')
const token = $('.caught-token')
const center = element => {
  const b = element.getBoundingClientRect()
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}
const limit = n => Math.min(1, Math.max(0, n))
const inView = rect => rect.bottom > 0 && rect.top < innerHeight
const press = (node, frames, ms) => {
  if (reduced.matches) return
  node.getAnimations().filter(anim => anim.id === 'press').forEach(anim => anim.cancel())
  return node.animate(frames, { duration: ms, easing: 'cubic-bezier(.23,1,.32,1)', id: 'press' })
}

// The pupils follow a spring, retaining velocity when the target changes.
let focus, eyeFrame, lastTime, looking = false
const eyes = $$('.character').map(frog => ({
  frog, pupils: [...frog.querySelectorAll('.socket img')], x: 0, y: 0, vx: 0, vy: 0,
}))
function gaze(at) {
  if (reduced.matches) return
  focus = at
  if (!eyeFrame) {
    lastTime = performance.now()
    eyeFrame = requestAnimationFrame(track)
  }
}
function track(time) {
  eyeFrame = 0
  if (reduced.matches) return
  const dt = Math.max(.001, Math.min(time - lastTime, 32) / 1000)
  lastTime = time
  const rects = eyes.map(item => item.frog.getBoundingClientRect())
  let moving = false
  for (const [i, eye] of eyes.entries()) {
    const rect = rects[i]
    if (!inView(rect)) continue
    const dx = focus ? focus.x - rect.left - rect.width / 2 : 0
    const dy = focus ? focus.y - rect.top - rect.height * .38 : 0
    const distance = Math.max(145, Math.hypot(dx, dy))
    for (const axis of ['x', 'y']) {
      const vel = 'v' + axis
      const target = axis === 'x' ? dx * 14 / distance : dy * 11 / distance
      const delta = target - eye[axis]
      eye[vel] += (delta * 430 - eye[vel] * 35) * dt
      eye[axis] += eye[vel] * dt
      if (Math.abs(delta) > .012 || Math.abs(eye[vel]) > .02) moving = true
    }
    for (const pupil of eye.pupils) pupil.style.translate = eye.x + '% ' + eye.y + '%'
  }
  if (moving) eyeFrame = requestAnimationFrame(track)
}
let pointer
window.addEventListener('pointermove', e => {
  if (!fine.matches || e.pointerType === 'touch') return
  pointer = { x: e.clientX, y: e.clientY }
  if (!looking) gaze(pointer)
}, { passive: true })
document.addEventListener('pointerleave', () => { pointer = null; if (!looking) gaze(null) })

function blink(frog) {
  if (reduced.matches || !inView(frog.getBoundingClientRect())) return
  for (const eye of frog.querySelectorAll('.socket')) {
    press(eye, [{ scale: '1' }, { scale: '1 .05', offset: .42 }, { scale: '1' }], 240)
  }
}
function wink() {
  if (!document.hidden && !looking && !reduced.matches) {
    blink(hero)
    blink(mini)
  }
  setTimeout(wink, 3800 + Math.random() * 4000)
}
setTimeout(wink, 3400)

// Each frame uses a curved centerline and displaced highlights. A single
// fixed canvas lets the same tongue reach any target in either scene.
function draw(from, to, width, recoil, fraction, hit) {
  const ctx = context
  ctx.clearRect(0, 0, innerWidth, innerHeight)
  const dx = to.x - from.x, dy = to.y - from.y
  const arc = Math.min(122, Math.hypot(dx, dy) * .46)
  const flip = dy > 0 ? -1 : 1
  const swing = Math.sin(recoil * Math.PI * 2)
  const bend = arc * flip * (.9 + swing * .52)
  const c1 = { x: from.x + dx * .36, y: from.y + dy * .09 + bend }
  const c2 = { x: from.x + dx * .59, y: from.y + dy * 1.45 - bend * .72 }
  const path = new Path2D()
  path.moveTo(from.x, from.y)
  path.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, to.x, to.y)
  ctx.lineCap = 'round'
  const layer = (color, w, shift) => {
    ctx.save()
    ctx.translate(0, width * shift)
    ctx.strokeStyle = color
    ctx.lineWidth = width * w
    ctx.stroke(path)
    ctx.restore()
  }
  layer('#8b254e', 1.03, .06)
  layer('#e63575', 1, 0)
  layer('#fd6392', .8, -.08)
  layer('#ff91af', .48, -.21)
  layer('#ffcbcf', .095, -.3)
  const radius = width * .77
  const end = ctx.createRadialGradient(to.x - radius * .25, to.y - radius * .55, 0, to.x, to.y, radius)
  end.addColorStop(0, '#ffe0e4')
  end.addColorStop(.28, '#ffa1ba')
  end.addColorStop(.7, '#ff4f87')
  end.addColorStop(1, '#c03065')
  ctx.fillStyle = end
  ctx.beginPath()
  ctx.arc(to.x, to.y, radius, 0, Math.PI * 2)
  ctx.fill()
  if (hit > 0 && hit < 1) {
    ctx.lineWidth = Math.max(1.5, width * .14 * (1 - hit))
    ctx.strokeStyle = '#ffdee5'
    for (let i = 0; i < 7; i++) {
      const a = i * 2 * Math.PI / 7 + fraction
      const r = width * (1.15 + hit * 1.6)
      const r2 = r + width * (1 - hit)
      ctx.beginPath()
      ctx.moveTo(to.x + Math.cos(a) * r, to.y + Math.sin(a) * r)
      ctx.lineTo(to.x + Math.cos(a) * r2, to.y + Math.sin(a) * r2)
      ctx.stroke()
    }
  }
}

let stop, intro
function lick(frog, target, { object, id, done, teaser = false } = {}) {
  clearTimeout(intro)
  stop?.()
  const head = frog.querySelector('.head')
  const mouth = frog.querySelector('.origin')
  const wide = frog === hero
  if (!context || reduced.matches || !inView(mouth.getBoundingClientRect())) {
    done?.()
    return
  }
  const started = performance.now(), startScroll = scrollY
  const ratio = Math.min(devicePixelRatio, 2)
  const base = center(mouth)
  const pad = wide ? 138 : 84
  const left = Math.max(0, Math.floor(Math.min(base.x, target.x) - pad))
  const top = Math.max(0, Math.floor(Math.min(base.y, target.y) - pad))
  const right = Math.min(innerWidth, Math.ceil(Math.max(base.x, target.x) + pad))
  const floor = wide ? pond.getBoundingClientRect().bottom + 42 : innerHeight
  const bottom = Math.min(innerHeight, floor, Math.ceil(Math.max(base.y, target.y) + pad))
  surface.width = Math.ceil((right - left) * ratio)
  surface.height = Math.ceil((bottom - top) * ratio)
  Object.assign(surface.style, { left: left + "px", top: top + "px",
    width: (right - left) + "px", height: (bottom - top) + "px", display: "block" })
  context.setTransform(ratio, 0, 0, ratio, -left * ratio, -top * ratio)
  const width = Math.max(9, Math.min(36, frog.offsetWidth * (wide ? .063 : .088)))
  const headMotion = press(head, [
    { scale: '1' }, { scale: '1.04 .91', offset: .14 },
    { scale: '.97 1.055', offset: .39 }, { scale: '1' },
  ], 580)
  const exitAt = wide ? 280 : 232
  const linger = teaser ? 340 : 85
  const retract = wide ? 310 : 226
  const finish = exitAt + linger + retract
  let frame, stuck = false
  looking = true
  gaze(target)
  if (id != null) token.textContent = id + 1
  stop = () => {
    stop = null
    cancelAnimationFrame(frame)
    headMotion?.cancel()
    frog.classList.remove('biting')
    surface.style.display = 'none'
    token.hidden = true
    if (object) {
      object.style.removeProperty('translate')
      object.style.removeProperty('opacity')
      object.style.removeProperty('scale')
    }
    looking = false
    gaze(pointer)
  }
  function tick(now) {
    const elapsed = Math.max(0, now - started)
    const from = center(mouth)
    if (Math.abs(scrollY - startScroll) > 18 || document.hidden) return stop()
    if (elapsed >= finish || reduced.matches) {
      stop()
      if (!reduced.matches) {
        blink(frog)
        press(head, [{ scale:'1' },{ scale:'1.05 .94',offset:.26 },{ scale:'.99 1.025',offset:.65 },{ scale:'1' }], 380)
        if (object) object.animate([{ opacity: 0, scale: .93 }, { opacity: 1, scale: 1 }], { duration: 250 })
      }
      done?.()
      return
    }
    const go = limit((elapsed - 52) / (exitAt - 52))
    const back = limit((elapsed - exitAt - linger) / retract)
    if (go > 0) {
      frog.classList.add('biting')
      const length = Math.max(.001, (1 - Math.pow(1 - go, 2.5)) * (1 - back * back))
      const x = from.x + (target.x - from.x) * length
      const y = from.y + (target.y - from.y) * length
      draw(from, { x, y }, width * (.7 + length * .3), back, length, (elapsed - exitAt) / (linger + 36))
      if (go === 1) {
        if (!stuck) {
          if (object) press(object, [{rotate:'0deg'},{rotate:'-12deg'},{rotate:'0deg'}], 240)
          stuck = true
        }
        if (object) {
          object.style.translate = (x - target.x) + 'px ' + (y - target.y) + 'px'
          object.style.scale = 1 - .75 * back ** 2
          object.style.opacity = limit((1 - back) * 4)
        } else if (id != null) {
          token.hidden = false
          token.style.transform = 'translate(' + (x - 15) + 'px,' + (y - 15) + 'px) scale(' + (1 - .5 * back) + ')'
        }
      }
    }
    frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
}
document.addEventListener('frog:catch', e => lick(mini, e.detail.at, { id: e.detail.id }))
let requested
function select() {
  if (requested == null || $('.workspace').hidden) return
  document.dispatchEvent(new CustomEvent('frog:select', { detail: requested }))
  requested = null
}
document.addEventListener('frog:ready', select)
pond.addEventListener('click', e => {
  const button = e.target.closest('[data-catch]')
  if (button) {
    requested = Number(button.dataset.catch)
    select()
    const moveToDemo = () => {
      $('.sample').scrollIntoView({ block: 'center', behavior: reduced.matches ? 'instant' : 'smooth' })
      $('#demo-title').focus({ preventScroll: true })
    }
    if (!e.detail) { stop?.(); moveToDemo(); return }
    const object = button.querySelector('.float')
    lick(hero, center(object), { object, done: moveToDemo })
  } else lick(hero, { x: e.clientX, y: e.clientY })
})
reduced.addEventListener('change', () => {
  if (reduced.matches) {
    stop?.()
    for (const eye of $$('.socket img')) eye.style.removeProperty('translate')
  }
})

let toast
for (const button of $$('[data-copy]')) {
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(button.dataset.copy)
      button.classList.add('copied')
      $('#notice').textContent = 'Command copied'
    } catch {
      const range = document.createRange()
      range.selectNodeContents(button.querySelector('code'))
      const selection = getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      $('#notice').textContent = 'Command selected. Copy it to continue.'
    }
    clearTimeout(toast)
    toast = setTimeout(() => {
      $('#notice').textContent = ''
      for (const b of $$('.copy')) b.classList.remove('copied')
    }, 1900)
  }
}
const reveal = new IntersectionObserver(entries => {
  for (const entry of entries) if (entry.isIntersecting) {
    entry.target.classList.add('shown')
    reveal.unobserve(entry.target)
  }
}, { threshold: .1 })
for (const el of $$('.reveal')) reveal.observe(el)
intro = setTimeout(() => {
  if (scrollY > 20 || reduced.matches || document.hidden || looking) return
  const fly = $('.f-ticket .float')
  lick(hero, center(fly), { object: fly, teaser: true })
}, 1750)
