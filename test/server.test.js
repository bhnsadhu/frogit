import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { once } from 'node:events'
import { request } from 'node:http'
import { connect } from 'node:net'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { serve } from '../src/server.js'

const model = { changes: ['header', 'footer', 'cart'], preview: 'example' }

async function viewer(t, options = {}) {
  const server = await serve({ model, preview: ids => ({ ids }), ...options })
  t.after(() => server.close())
  assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+\/#[0-9a-f]{64}$/)
  const { host, port, origin, hash } = new URL(server.url)
  const auth = { host, origin, authorization: 'Bearer ' + hash.slice(1), 'content-type': 'application/json' }
  function send({ method = 'POST', path = '/api', headers = {}, body = { action: 'model' } } = {}) {
    return new Promise((resolve, reject) => {
      const req = request({
        hostname: '127.0.0.1', port, path, method,
        headers: method === 'POST' ? { ...auth, ...headers } : headers,
      }, res => {
        const data = []
        res.on('error', reject)
        res.on('data', chunk => data.push(chunk))
        res.on('end', () => {
          const bytes = Buffer.concat(data)
          resolve({ status: res.statusCode, headers: res.headers, bytes, json: () => JSON.parse(bytes) })
        })
      })
      req.on('error', reject)
      if (method !== 'POST') req.end()
      else if (Buffer.isBuffer(body)) {
        req.write(body)
        req.end()
      } else req.end(JSON.stringify(body))
    })
  }
  return { ...server, auth, send }
}

test('loopback viewer serves only its public assets and prevents caching or framing', async t => {
  const { send, auth } = await viewer(t)
  for (const [path, type] of [['/robots.txt', 'text/plain'], ['/inter.woff2', 'font/woff2']]) {
    const file = await send({ method: 'GET', path })
    assert.equal(file.status, 200)
    assert.equal(file.headers['content-type'].split(';')[0], type)
    assert.deepEqual(file.bytes, await readFile(new URL('../public' + path, import.meta.url)))
    assert.equal(file.headers['cache-control'], 'no-store')
    assert.equal(file.headers['referrer-policy'], 'no-referrer')
    assert.match(file.headers['content-security-policy'], /frame-ancestors 'none'/)
    assert.match(file.headers['content-security-policy'], /connect-src 'self'/)
    assert.ok(!file.bytes.includes(auth.authorization))
  }
  for (const path of ['/index.html', '/robots.txt?x=1', '/package.json', '/OFL.txt', '/../src/server.js']) {
    assert.equal((await send({ method: 'GET', path })).status, 404)
  }
  assert.equal((await send({ method: 'GET', path: '/robots.txt', headers: { host: 'other.example' } })).status, 403)
  assert.equal((await send({ method: 'GET' })).status, 405)
  assert.equal((await send({ method: 'OPTIONS' })).status, 405)
  assert.equal((await send({ path: '/app.js' })).status, 404)
})

test('API requires its own bearer token, origin and host', async t => {
  const a = await viewer(t)
  const b = await viewer(t)
  assert.notEqual(a.auth.authorization, b.auth.authorization)
  for (const headers of [
    { authorization: '' }, { authorization: b.auth.authorization },
    { host: 'localhost' }, { origin: '' }, { origin: 'null' },
    { origin: b.auth.origin }, { origin: [a.auth.origin, a.auth.origin] },
    { origin: a.auth.origin + '.example' },
  ]) {
    const res = await a.send({ headers })
    assert.equal(res.status, 403)
    assert.equal(res.headers['access-control-allow-origin'], undefined)
    assert.equal(res.bytes.includes(a.auth.authorization), false)
  }
  const data = await a.send({ headers: { 'content-type': 'application/json; charset=UTF-8' } })
  assert.equal(data.status, 200)
  assert.equal(data.headers['cache-control'], 'no-store')
  assert.deepEqual(data.json(), model)
})

test('rejects invalid bodies, extra fields, oversized streams and out-of-range selections', async t => {
  const calls = []
  const { send } = await viewer(t, { preview: ids => { calls.push(ids); return { ids } } })
  assert.equal((await send({ headers: { 'content-type': 'text/plain' } })).status, 415)
  assert.equal((await send({ body: Buffer.alloc(30_000, 32) })).status, 413)
  assert.equal((await send({ body: 'a'.repeat(20_000) })).status, 413)
  const invalidIds = [null, 1, {}, [-1], [3], [1, 1], ['0'], [true], [1.2], [0, 1, 2, 3]]
  for (const body of [
    null, 'model', {}, [], Buffer.from('{'), Buffer.from([0xff]), { action: 'preview' },
    { action: 'save' }, { action: 'model', ids: [] }, { action: 'preview', ids: [0], file: 'index.html' },
    ...invalidIds.map(ids => ({ action: 'preview', ids })),
  ]) {
    assert.equal((await send({ body })).status, 400)
  }
  assert.deepEqual(calls, [])
  for (const ids of [[], [1], [2, 0, 1]]) {
    const result = await send({ body: { action: 'preview', ids } })
    assert.equal(result.status, 200)
    assert.deepEqual(result.json(), { ids })
  }
  assert.deepEqual(calls, [[], [1], [2, 0, 1]])
})

test('previews run one at a time and a failed render does not block the next one', async t => {
  const calls = []
  let active = 0
  const { send } = await viewer(t, { preview: async ids => {
    calls.push(ids)
    active++
    assert.equal(active, 1)
    await delay(25)
    active--
    if (ids.includes(1)) throw new Error('private rendering details')
    return { patch: 'style.css', ids }
  } })
  const results = await Promise.all([0, 1, 2].map(i => send({ body: { action: 'preview', ids: [i] } })))
  assert.equal(calls.length, 3)
  assert.deepEqual(results.map(r => r.status), [200, 500, 200])
  assert.doesNotMatch(results[1].bytes.toString(), /private rendering details/)
  assert.deepEqual(results[2].json(), { patch: 'style.css', ids: [2] })
})

test('explicit close is idempotent and notifies the caller exactly once', { timeout: 2000 }, async t => {
  let closed = 0
  const { send, close, url } = await viewer(t, { onClose: () => { closed++ } })
  const socket = connect(Number(new URL(url).port), '127.0.0.1')
  socket.on('error', () => {})
  t.after(() => socket.destroy())
  await once(socket, 'connect')
  await delay(20)
  await Promise.all([close(), close()])
  assert.equal(closed, 1)
  await assert.rejects(send())
})

test('the idle timeout waits for a busy preview, then closes the listener', { timeout: 4000 }, async t => {
  const closed = Promise.withResolvers()
  const { send, close } = await viewer(t, {
    idleMs: 120,
    preview: async () => { await delay(210); return { patch: 'done' } },
    onClose: closed.resolve,
  })
  assert.equal((await send({ body: { action: 'preview', ids: [] } })).status, 200)
  assert.equal((await send()).status, 200)
  await closed.promise
  await close()
  await assert.rejects(send())
})

test('only the current private viewer can keep or undo, including when requests race', async t => {
  const state = { ...model, version: 0 }
  const calls = []
  const { send } = await viewer(t, {
    model: state,
    keep: async ids => {
      calls.push(ids)
      await delay(15)
      return { version: ++state.version }
    },
    undo: () => {
      calls.push('undo')
      return { version: ++state.version }
    },
  })
  const keep = { action: 'keep', ids: [0], version: 0 }
  const undo = { action: 'undo', version: 1 }
  for (const body of [keep, undo]) {
    assert.equal((await send({ headers: { origin: 'null' }, body })).status, 403)
    assert.equal((await send({ headers: { authorization: '' }, body })).status, 403)
    assert.equal((await send({ body: { ...body, path: 'style.css' } })).status, 400)
  }
  for (const ids of [[], [3], [-1], [1, 1], ['0'], null]) {
    assert.equal((await send({ body: { ...keep, ids } })).status, 400)
  }
  assert.deepEqual(calls, [])
  const requests = await Promise.all([send({ body: keep }), send({ body: keep })])
  assert.deepEqual(requests.map(r => r.status).sort(), [200, 409])
  assert.equal((await send({ body: undo })).status, 200)
  assert.equal((await send({ body: undo })).status, 409)
  assert.deepEqual(calls, [[0], 'undo'])
  const sample = await viewer(t)
  assert.equal((await sample.send({ body: keep })).status, 400)
  assert.equal((await sample.send({ body: undo })).status, 400)
})

test('React restart retries a stale bundle and keeps Undo if the app never updates', async t => {
  for (const updated of [true, false]) {
    const state = { version: 1, kept: { target: 0 }, react: true, canRestart: true, targets: [{}], after: 'original' }
    let calls = 0
    const { send } = await viewer(t, {
      model: state, restore: () => {}, undo: () => ({ version: ++state.version }),
      restart: () => ({ model: { ...state, kept: null, after: ++calls === 2 && updated ? 'saved' : 'original' } }),
    })
    const response = await send({ body: { action: 'restart', version: 1 } })
    assert.equal(calls, 2)
    if (updated) {
      assert.equal(response.status, 200)
      assert.equal((await send()).json().after, 'saved')
    } else {
      assert.equal(response.status, 409)
      assert.match(response.json().error, /rebuild/)
      assert.equal((await send({ body: { action: 'undo', version: 1 } })).status, 200)
    }
  }
})
