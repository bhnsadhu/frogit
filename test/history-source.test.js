import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { project } from '../src/project.js'

const page = 'index.html'
const style = 'styles/shop [1].CSS'
const first = '.buy { color: red }\n'
const second = '.buy { color: green }\n'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'frogit-history-'))
  t.after(() => rm(root, { force: true, recursive: true }))
  const git = (...args) => execFileSync('git', [
    '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false',
    '-c', 'core.hooksPath=/dev/null', '-c', 'core.autocrlf=false', ...args,
  ], { cwd: root, encoding: 'utf8' }).trim()
  const put = (file, body) => writeFile(join(root, file), body)
  function commit(subject) {
    git('add', '-A')
    git('commit', '-qm', subject)
    return git('rev-parse', 'HEAD')
  }
  git('init', '-q', '--template=')
  git('symbolic-ref', 'HEAD', 'refs/heads/main')
  await mkdir(join(root, 'styles'))
  await put(page, '<button>Buy</button>')
  await put(style, first)
  return { root, git, put, commit }
}

test('clean history starts at the chosen base and counts only its first-parent chain', async t => {
  const { root, git, put, commit } = await fixture(t)
  const start = commit('Shop · café')
  git('checkout', '-qb', 'side')
  await put('other.htm', '<p>Only on side</p>')
  commit('Side branch')
  git('checkout', '-q', 'main')
  await put(style, second)
  const middle = commit('Recolor')
  git('merge', '-q', '--no-ff', 'side', '-m', 'Merge side')
  const tip = git('rev-parse', 'HEAD')
  await assert.rejects(project(root), /No changes/)
  for (const history of [-1, 2.5, '1', null, 101]) {
    await assert.rejects(project(root, { history }), /history/i)
  }
  const source = await project(root, { history: 100 })
  assert.equal(source.edits.size, 0)
  assert.equal(source.root, undefined)
  assert.deepEqual(source.timeline.map(c => c.revision), [tip, middle, start])
  assert.deepEqual(source.timeline.map(c => c.subject), ['Merge side', 'Recolor', 'Shop · café'])
  for (const item of source.timeline) assert.ok(Number.isFinite(Date.parse(item.date)))
  assert.equal(await source.timeline[0].read('other.htm'), '<p>Only on side</p>')
  assert.equal(await source.timeline[1].read('other.htm'), null)
  assert.equal(await source.timeline[2].read(style), first)
  const limited = await project(root, { base: 'HEAD~1', history: 1 })
  assert.deepEqual(limited.timeline.map(c => c.revision), [middle])
  assert.equal(await limited.working('other.htm'), null)
})

test('historical reads are literal and exclude unsafe, invalid and oversized sources', async t => {
  const { root, put, commit } = await fixture(t)
  await put('styles/shop 1.CSS', 'Different name')
  await put('.private.css', 'hidden')
  await put('old.htm', 'Retired page')
  await put('ignore.js', 'script')
  await put('invalid.css', Buffer.from([0xff]))
  await put('binary.css', 'a\0b')
  await put('huge.css', Buffer.alloc(1024 * 1024 + 1, 65))
  if (process.platform !== 'win32') await symlink(page, join(root, 'alias.html'))
  commit('Original files')
  await rm(join(root, 'old.htm'))
  commit('Removed old page')
  await put('untracked.css', 'untracked')
  const source = await project(root, { history: 2 })
  const [head, previous] = source.timeline
  assert.equal(await previous.read(style), first)
  assert.equal(await previous.read('old.htm'), 'Retired page')
  assert.equal(await head.read('old.htm'), null)
  assert.equal(await source.working('old.htm'), null)
  await assert.rejects(source.writerFor(['old.htm']), /reviewed/)
  for (const file of ['../index.html', '.private.css', 'ignore.js', 'invalid.css', 'binary.css',
    'huge.css', 'untracked.css', 'alias.html', 'styles/../index.html', '/index.html', null]) {
    assert.equal(await previous.read(file), null, String(file))
    assert.equal(await head.read(file), null, String(file))
    assert.equal(await source.working(file), null, String(file))
  }
  await assert.rejects(source.writerFor(['invalid.css']), /reviewed/)
})

test('previously clean files can be restored and undone without touching other working edits', async t => {
  const { root, put, commit } = await fixture(t)
  commit('Red')
  await put(style, second)
  commit('Green')
  const source = await project(root, { history: 2 })
  const oldStyle = await source.timeline[1].read(style)
  await assert.rejects(source.writerFor([style]), /reviewed/)
  assert.equal(await source.working(style), second)
  const writer = await source.writerFor(new Set([style]))
  const newer = '<button>Just typed</button>'
  await put(page, newer)
  const backup = await writer.keep(new Map([[style, oldStyle]]))
  assert.equal(await readFile(join(root, style), 'utf8'), first)
  assert.equal(await readFile(join(backup, style), 'utf8'), second)
  await writer.undo(backup)
  assert.equal(await readFile(join(root, style), 'utf8'), second)
  assert.equal(await readFile(join(root, page), 'utf8'), newer)
})

test('working history retains the reviewed CRLF bytes and refuses newer changes', async t => {
  const { root, put, commit } = await fixture(t)
  commit('Base')
  const raw = second.replace('\n', '\r\n')
  await put(style, raw)
  const source = await project(root, { history: 1 })
  assert.equal(await source.working(style), source.edits.get(style).after)
  assert.equal(await source.working(style), second)
  const writer = await source.writerFor([style])
  const backup = await writer.keep(new Map([[style, first]]))
  await writer.undo(backup)
  assert.equal(await readFile(join(root, style), 'utf8'), raw)
  await put(style, '.buy { color: pink }\n')
  assert.equal(await source.working(style), second)
  assert.match((await source.writerFor([style])).reason, /changed/i)
})

test('a symlinked working directory cannot supply a writable snapshot',
  { skip: process.platform === 'win32' }, async t => {
    const { root, commit } = await fixture(t)
    commit('Base')
    const source = await project(root, { history: 1 })
    await rename(join(root, 'styles'), join(root, 'moved'))
    await symlink('moved', join(root, 'styles'), 'dir')
    assert.equal(await source.working(style), null)
    await assert.rejects(source.writerFor([style]), /reviewed/)
  })

test('batched reads keep path boundaries and recheck a component before saving only its linked stylesheet', async t => {
  const { root, put, commit } = await fixture(t)
  const file = 'App.tsx'
  const component = 'export const App = () => <button className="buy">Buy</button>'
  await put(file, component)
  await put('ignored.txt', 'other')
  commit('Start')
  await put(style, second)
  commit('Change the stylesheet')
  const source = await project(root, { url: 'http://localhost:5173', history: 2 })
  const old = source.timeline[1]
  await source.working(file)
  await source.working(style)
  assert.equal(await old.read(style), null)
  source.matchStyle(style)
  assert.deepEqual(await old.readMany([file, style, 'ignored.txt', '../App.tsx', '.git/config', file]),
    new Map([[file, component], [style, first]]))
  assert.equal(await old.read(style), first)
  const writer = await source.writerFor([style], file)
  await put(file, component.replace('buy', 'order'))
  await assert.rejects(writer.keep(new Map([[style, first]])), /changed/)
  assert.equal(await readFile(join(root, style), 'utf8'), second)
})
