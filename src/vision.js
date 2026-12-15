import { PNG } from 'pngjs'

const TOLERANCE = 4
const MAX_BOXES = 24
const MAX_FRAGMENTS = 2048

function decode(buffer, size) {
  const image = PNG.sync.read(buffer)
  if (size && (image.width !== size.width || image.height !== size.height)) {
    throw new Error('Screenshots must have the same dimensions. Capture the page at a fixed viewport size.')
  }
  return image
}

// Compare premultiplied channels so hidden colors in transparent pixels never
// count. Ignore tiny differences from rounding and font rasterization.
function different(a, b, i) {
  const alpha = a[i + 3]
  const beta = b[i + 3]
  return Math.abs(alpha - beta) > TOLERANCE ||
    Math.abs(a[i] * alpha - b[i] * beta) > 255 * TOLERANCE ||
    Math.abs(a[i + 1] * alpha - b[i + 1] * beta) > 255 * TOLERANCE ||
    Math.abs(a[i + 2] * alpha - b[i + 2] * beta) > 255 * TOLERANCE
}

function byArea(a, b) {
  return b.pixels - a.pixels || a.y - b.y || a.x - b.x
}

// The mask doubles as the visited set. One queue serves every 8-connected
// component, including thin diagonals, outlines, and single-pixel rules.
function fragments(mask, width, count) {
  const queue = new Uint32Array(count)
  const parts = []
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start]) continue
    mask[start] = 0
    queue[0] = start
    let pixels = 1
    let left = width, right = 0, top = Math.floor(start / width), bottom = top
    for (let head = 0; head < pixels; head++) {
      const p = queue[head]
      const x = p % width
      const y = Math.floor(p / width)
      left = Math.min(left, x)
      right = Math.max(right, x)
      bottom = Math.max(bottom, y)
      const x0 = Math.max(0, x - 1)
      const x1 = Math.min(width - 1, x + 1)
      const last = Math.min(mask.length - width, p - x + width)
      for (let row = Math.max(0, p - x - width); row <= last; row += width) {
        for (let n = row + x0; n <= row + x1; n++) {
          if (mask[n]) {
            mask[n] = 0
            queue[pixels++] = n
          }
        }
      }
    }
    parts.push({ x: left, y: top, w: right - left + 1, h: bottom - top + 1, pixels })
    if (parts.length === MAX_FRAGMENTS * 2) parts.sort(byArea).length = MAX_FRAGMENTS
  }
  return parts
}

function sameLabel(a, b) {
  const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  if (overlapX >= 0 && overlapY >= 0) return true
  // Include dots and accents, without joining consecutive lines of text.
  const height = Math.max(a.h, b.h)
  if (overlapX > 0 && overlapY >= -3 && height > 4 &&
    Math.min(a.h, b.h) <= 4 && Math.min(a.w, b.w) <= 12) return true
  if (height > 80 || overlapY < Math.min(a.h, b.h) * 0.5) return false
  if (-overlapX > Math.min(14, Math.max(3, height * 0.65))) return false
  if (a.w > a.h * 1.4 && b.w > b.h * 1.4) return false
  // Letters are often narrow or sparsely filled. Keep neighboring solid
  // buttons separate even when they share the exact same changed style.
  return a.w < a.h * 0.75 || b.w < b.h * 0.75 ||
    a.pixels < a.w * a.h * 0.75 || b.pixels < b.w * b.h * 0.75
}

function boxesFor(mask, width, pixels) {
  if (!pixels) return []
  const parts = fragments(mask, width, pixels).sort((a, b) => a.x - b.x || a.y - b.y)
  const groups = []
  for (const part of parts) {
    for (let i = groups.length - 1; i >= 0; i--) {
      const other = groups[i]
      if (other.x + other.w + 14 < part.x || !sameLabel(other, part)) continue
      const right = Math.max(part.x + part.w, other.x + other.w)
      const bottom = Math.max(part.y + part.h, other.y + other.h)
      part.x = Math.min(part.x, other.x)
      part.y = Math.min(part.y, other.y)
      part.w = right - part.x
      part.h = bottom - part.y
      part.pixels += other.pixels
      groups.splice(i, 1)
    }
    groups.push(part)
  }
  // Bound the number of click targets without inflating them across empty
  // space. The total pixel count still includes every smaller fragment.
  return groups.sort(byArea).slice(0, MAX_BOXES).sort((a, b) => a.y - b.y || a.x - b.x)
}

export function analyze(original, proposed, without, repeat) {
  const size = decode(proposed)
  const after = size.data
  const before = decode(original, size).data
  const again = repeat ? decode(repeat, size).data : after
  const changed = new Uint32Array(size.width * size.height)
  let count = 0
  for (let i = 0; i < after.length; i += 4) {
    if (different(before, after, i) && !different(after, again, i)) changed[count++] = i
  }
  const mask = new Uint8Array(changed.length)
  return without.map(buffer => {
    const omitted = decode(buffer, size).data
    let pixels = 0
    for (let j = 0; j < count; j++) {
      const i = changed[j]
      if (different(after, omitted, i)) {
        mask[i / 4] = 1
        pixels++
      }
    }
    return { pixels, boxes: boxesFor(mask, size.width, pixels) }
  })
}

export function compare(original, proposed, selected, repeat) {
  const size = decode(proposed)
  const after = size.data
  const before = decode(original, size).data
  const kept = decode(selected, size).data
  const again = repeat ? decode(repeat, size).data : after
  let pixels = 0, unexpected = 0, remaining = 0
  for (let i = 0; i < after.length; i += 4) {
    if (different(after, again, i)) continue
    const proposedChange = different(before, after, i)
    const keptChange = different(before, kept, i)
    const mismatch = different(kept, after, i)
    if (keptChange) pixels++
    if (keptChange && (!proposedChange || mismatch)) unexpected++
    if (proposedChange && mismatch) remaining++
  }
  return { pixels, unexpected, remaining }
}
