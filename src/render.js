import { chromium } from 'playwright-core'
import { posix } from 'node:path'
import { safeName } from './project.js'

const origin = 'https://frogit.invalid'
const mime = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', avif: 'image/avif', webp: 'image/webp',
  gif: 'image/gif', svg: 'image/svg+xml', ico: 'image/x-icon', woff2: 'font/woff2', woff: 'font/woff',
  ttf: 'font/ttf', otf: 'font/otf',
}

export async function launch() {
  const choices = process.env.FROGIT_CHROME ? [{ executablePath: process.env.FROGIT_CHROME }] :
    [{ channel: 'chrome' }, {}, { channel: 'msedge' }]
  for (const opts of choices) {
    try {
      // Hashes distinguish visual changes. GPU rasterization can turn one
      // resized photo into several different PNGs across isolated contexts.
      return await chromium.launch({ headless: true, handleSIGINT: false, handleSIGTERM: false, ...opts,
        args: ['--disable-background-networking', '--disable-gpu'] })
    } catch { /* Try the next installed browser. */ }
  }
  throw new Error('Install Chrome or Edge, or set FROGIT_CHROME to your Chromium executable.')
}

// A loaded image with decoding="async" can still be blank in the first
// screenshot. Wait for visible pixels, including images moved by an edit.
// Never let an unavailable font or image hold the review open indefinitely.
export async function readyForCapture(tab) {
  const ready = tab.evaluate(async () => {
    const visible = [...document.images].filter(image => {
      const { top, right, bottom, left } = image.getBoundingClientRect()
      return top < innerHeight && left < innerWidth && bottom > 0 && right > 0
    })
    await Promise.allSettled([document.fonts.ready, ...visible.map(image => image.decode())])
  })
  // Timers inside a script-disabled page may never fire.
  let timer
  try {
    await Promise.race([ready, new Promise(resolve => { timer = setTimeout(resolve, 3000) })])
  } finally { clearTimeout(timer) }
}

// Every render gets an isolated browser context. Serve only captured local files.
// No project server, build, dependencies or page scripts are needed.
export function renderer(browser, source, { width, height }) {
  const blocked = new Set()
  const folder = posix.dirname(source.page)
  const prefix = folder === '.' ? '' : folder + '/'
  // Preserve the page path so the browser resolves parent links and CSS imports.
  const target = origin + '/' + source.page.split('/').map(encodeURIComponent).join('/')
  async function draw(contents, inspect) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1,
      javaScriptEnabled: false, serviceWorkers: 'block', reducedMotion: 'reduce', colorScheme: 'light' })
    try {
      const tab = await ctx.newPage()
      await ctx.route('**/*', async route => {
        const req = route.request()
        try {
          const url = new URL(req.url())
          if (url.origin !== origin || (req.isNavigationRequest() && req.url() !== target)) {
            blocked.add(url.origin)
            return await route.abort()
          }
          const file = decodeURIComponent(url.pathname.slice(1))
          const type = mime[posix.extname(file).slice(1).toLowerCase()]
          if (safeName(file) && type) {
            let body = contents.get(file) ?? await source.asset(file)
            // A folder such as public/ can also be the deployed web root.
            if (body == null && !file.startsWith(prefix)) {
              const local = prefix + file
              if (safeName(local)) body = contents.get(local) ?? await source.asset(local)
            }
            if (body != null) return await route.fulfill({ contentType: type, body,
              headers: { 'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; base-uri 'none'" } })
          }
          if (req.resourceType() !== 'script' && !file.endsWith('favicon.ico')) blocked.add(file)
          await route.abort()
        } catch { await route.abort().catch(() => {}) }
      })
      await tab.goto(target, { waitUntil: 'load', timeout: 12000 })
      await readyForCapture(tab)
      if (inspect) await inspect(tab)
      const image = await tab.screenshot({ timeout: 10000, animations: 'disabled' })
      return image
    } finally { await ctx.close() }
  }
  return { draw, blocked }
}
