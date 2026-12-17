import { WorkspaceError } from './workspace.js'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/versions.js', ['versions.js', 'text/javascript; charset=utf-8']],
  ['/selection.js', ['selection.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/logo.svg', ['logo.svg', 'image/svg+xml']],
  ['/robots.txt', ['robots.txt', 'text/plain; charset=utf-8']],
  ['/inter.woff2', ['inter.woff2', 'font/woff2']],
])

const headers = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
}

function send(res, data, type = 'application/json; charset=utf-8', status = 200) {
  if (res.destroyed) return
  const body = Buffer.isBuffer(data) ? data : JSON.stringify(data)
  res.writeHead(status, { ...headers, 'Content-Type': type })
  res.end(body)
}

function fail(res, status, error) {
  res.shouldKeepAlive = false
  send(res, { error }, undefined, status)
}

function single(req, name) {
  const values = req.headersDistinct[name]
  return values?.length === 1 ? values[0] : ''
}

const MAX_BYTES = 16 * 1024

async function readAction(req, model) {
  if (Number(req.headers['content-length']) > MAX_BYTES) throw new RangeError()
  let size = 0
  const chunks = []
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > MAX_BYTES) throw new RangeError()
    chunks.push(chunk)
  }
  const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const { action, ids, target, choice } = body
  const keys = Object.keys(body).length
  if (keys === 1 && action === 'model') return body
  const versioned = Number.isSafeInteger(body.version) && body.version >= 0
  if (keys === 2 && action === 'undo' && versioned) return body
  if (model.targets) {
    if (keys === 2 && versioned && action === 'restart' && model.canRestart) return body
    if (!Number.isInteger(target) || target < 0 || target >= model.targets.length) return null
    if (keys === 2 && action === 'versions') return body
    if (keys === 4 && versioned && (action === 'restore' || action === 'diff') &&
        typeof choice === 'string' && /^[a-f0-9]{64}$/.test(choice)) return body
    return null
  }
  const count = model.changes.length
  const preview = keys === 2 && action === 'preview'
  const keep = keys === 3 && action === 'keep' && versioned && ids?.length > 0
  if ((preview || keep) && Array.isArray(ids) && ids.length <= count &&
      ids.every(id => Number.isInteger(id) && id >= 0 && id < count) && new Set(ids).size === ids.length) {
    return body
  }
  return null
}

export async function serve({ model, preview, keep, versions, diff, restore, undo, restart, idleMs = 30 * 60_000, onClose }) {
  const token = randomBytes(32).toString('hex')
  const bearer = Buffer.from('Bearer ' + token)
  let host, closing, timer
  let queue = Promise.resolve()
  let pending = 0

  function close() {
    if (!closing) {
      clearTimeout(timer)
      // A browser can preconnect without sending any request. Such sockets
      // can keep close() waiting forever, even after the idle timer fires.
      closing = new Promise(resolve => {
        server.close(resolve)
        server.closeAllConnections()
      }).then(() => queue).then(() => onClose?.())
    }
    return closing
  }

  function resetIdle() {
    clearTimeout(timer)
    if (!closing && !pending) timer = setTimeout(() => close().catch(() => {}), idleMs)
  }

  async function handle(req, res) {
    if (single(req, 'host') !== host) return fail(res, 403, 'Invalid local address.')
    if (req.method === 'GET' && assets.has(req.url)) {
      const [name, type] = assets.get(req.url)
      const file = await readFile(new URL('../public/' + name, import.meta.url))
      resetIdle()
      return send(res, file, type)
    }
    if (req.url !== '/api') return fail(res, 404, 'Page not found.')
    if (req.method !== 'POST') return fail(res, 405, 'Send a POST request.')
    const auth = Buffer.from(single(req, 'authorization'))
    if (single(req, 'origin') !== 'http://' + host ||
        auth.length !== bearer.length || !timingSafeEqual(auth, bearer)) {
      return fail(res, 403, 'Open the private link printed in your terminal.')
    }
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(single(req, 'content-type'))) {
      return fail(res, 415, 'Send a JSON request.')
    }
    let body
    try {
      body = await readAction(req, model)
    } catch (error) {
      if (error instanceof RangeError) return fail(res, 413, 'Request too large.')
    }
    if (closing || res.destroyed) return
    if (!body) return fail(res, 400, 'Invalid request.')
    const writing = ['keep', 'restore', 'undo'].includes(body.action)
    if (body.action === 'versions' && !versions) return fail(res, 400, 'Use the sample versions.')
    if (body.action === 'diff' && !diff) return fail(res, 400, 'No file changes available.')
    if (writing && (!(keep || restore) || !undo)) return fail(res, 400, 'This review is read-only.')

    // The browser and scratch files belong to one preview at a time. Keep
    // the queue usable after an error and pause idle shutdown during work.
    pending++
    resetIdle()
    const job = queue.then(async () => {
      if (closing || res.destroyed) return
      if (body.action === 'model') return model
      if (body.action === 'versions') return versions(body.target)
      if (body.action === 'preview') return preview(body.ids)
      if (body.version !== model.version) throw new WorkspaceError('This review changed in another tab. Refresh the page.')
      if (body.action === 'restart') {
        if (!model.kept || !restart) throw new WorkspaceError('Save a version first.')
        let next = await restart()
        // File watchers can serve the old bundle just after an atomic save.
        // Every offered restore has a different rendering from model.after.
        if (model.react && next.model.after === model.after) {
          next = await restart()
          if (next.model.after === model.after) {
            throw new WorkspaceError('The local app still shows the old page. Wait for it to rebuild and try again. Undo is still available.')
          }
        }
        next.model.version = model.version + 1
        next.model.canRestart = true
        model = next.model
        versions = next.versions
        diff = next.diff
        restore = next.restore
        undo = next.undo
        return { version: model.version }
      }
      if (body.action === 'diff') return diff(body.target, body.choice)
      if (body.action === 'restore') return restore(body.target, body.choice)
      return body.action === 'keep' ? keep(body.ids) : undo()
    })
    queue = job.then(() => {}, () => {})
    try {
      send(res, await job)
    } catch (error) {
      if (error instanceof WorkspaceError) fail(res, 409, error.message)
      else fail(res, 500, writing ? 'Could not verify these files. Check your project and restart Frogit.' :
        'Could not render the selection. Try a different combination.')
    } finally {
      pending--
      resetIdle()
    }
  }

  const server = createServer({ headersTimeout: 10_000, requestTimeout: 15_000 }, (req, res) => {
    handle(req, res).catch(() => {
      if (res.headersSent) res.destroy()
      else fail(res, 500, 'Could not serve this request.')
    })
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject)
      host = '127.0.0.1:' + server.address().port
      resolve()
    })
  })
  resetIdle()
  return { url: 'http://' + host + '/#' + token, close }
}
