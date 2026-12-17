import { readyForCapture } from './render.js'

// Only the explicitly supplied local route runs scripts. Capture its hydrated
// markup and assets once. No preview needs the app server or its runtime.
export async function appSnapshot(browser, url, viewport) {
  const { origin } = new URL(url)
  const options = { viewport, deviceScaleFactor: 1, serviceWorkers: 'block',
    reducedMotion: 'reduce', colorScheme: 'light', acceptDownloads: false }
  const live = await browser.newContext(options)
  const blocked = new Set()
  const assets = new Map()
  let snapshot, address, bytes = 0
  try {
    const tab = await live.newPage()
    // A dev server may try to open a hot-reload socket. Freeze this one visit.
    await live.routeWebSocket('**/*', () => {})
    await live.route('**/*', async route => {
      const request = route.request()
      const location = request.url()
      const stop = () => {
        blocked.add(location)
        return route.abort().catch(() => {})
      }
      if (new URL(location).origin !== origin || !['GET', 'HEAD'].includes(request.method())) return stop()
      try {
        // Inspect redirects before the browser follows them, including assets.
        const response = await route.fetch({ maxRedirects: 0, timeout: 30000 })
        const { location: redirect, 'content-type': contentType } = response.headers()
        if (redirect && new URL(redirect, location).origin !== origin) return stop()
        if (response.ok() && ['stylesheet', 'font', 'image'].includes(request.resourceType())) {
          const body = await response.body()
          if (bytes + body.length <= 48 * 1024 * 1024) {
            assets.set(location, { body, contentType })
            bytes += body.length
          } else blocked.add(location)
        }
        await route.fulfill({ response })
      } catch { await stop() }
    })
    const response = await tab.goto(url, { timeout: 35000 })
    if (!response?.ok()) throw new Error()
    // Allow client-side requests and hydration, without waiting indefinitely
    // for polling apps or Next's development connection to go idle.
    await tab.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {})
    address = tab.url()
    if (new URL(address).origin !== origin) throw new Error()
    snapshot = await tab.evaluate(() => {
      const root = document.documentElement.cloneNode(true)
      const copies = root.querySelectorAll('body *')
      const styles = root.querySelectorAll('style')
      document.querySelectorAll('style').forEach((style, i) => {
        if (!style.textContent && style.sheet) {
          styles[i].textContent = Array.from(style.sheet.cssRules, rule => rule.cssText).join('\n')
        }
      })
      root.querySelectorAll('script,noscript,iframe,object,embed,meta[http-equiv],nextjs-portal,link:not([rel~="stylesheet"])')
        .forEach(node => node.remove())
      // Dev builds sometimes expose the component that produced a DOM node.
      // Use it to rule out unrelated files, never as a path to read or write.
      const owners = []
      document.querySelectorAll('body *').forEach((node, index) => {
        if (!root.contains(copies[index])) return
        const field = Object.keys(node).find(key => key.startsWith('__reactFiber$'))
        const owner = field && node[field]?._debugOwner
        const name = owner?.name || owner?.type?.name
        owners.push([node.localName, typeof name === 'string' ? name : ''])
      })
      return { html: '<!doctype html>' + root.outerHTML, owners }
    })
  } catch {
    throw new Error('Could not load the local app. Start its dev server and check the route passed to --url.')
  } finally { await live.close() }

  async function draw(inspect) {
    const ctx = await browser.newContext({ ...options, javaScriptEnabled: false })
    try {
      const tab = await ctx.newPage()
      await ctx.route('**/*', route => {
        const request = route.request()
        if (request.isNavigationRequest() && request.url() === address.split('#')[0]) {
          return route.fulfill({ body: snapshot.html, contentType: 'text/html; charset=utf-8',
            headers: { 'Content-Security-Policy': "default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; base-uri 'none'" } })
        }
        const asset = assets.get(request.url())
        if (asset && !request.isNavigationRequest()) return route.fulfill(asset)
        return route.abort()
      })
      await tab.goto(address, { timeout: 12000 })
      // The snapshot is a still frame. Measure the new layout immediately,
      // without reading an intermediate width or height from a transition.
      await tab.evaluate(() => {
        const style = document.createElement('style')
        style.textContent = '*, *::before, *::after { transition: none !important; }'
        document.head.append(style)
      })
      await readyForCapture(tab)
      const result = await inspect(tab)
      await readyForCapture(tab)
      const png = await tab.screenshot({ timeout: 10000, animations: 'disabled' })
      return { png, result }
    } finally { await ctx.close() }
  }
  return { draw, owners: snapshot.owners, blocked: blocked.size, path: new URL(address).pathname }
}
