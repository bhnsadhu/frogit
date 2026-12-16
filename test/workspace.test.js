import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmod, link, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { project } from '../src/project.js'

const file = 'styles/shop.css'
const base = '.buy{color:red}\n.sell{color:blue}\n'
const kept = base.replace('red', 'green')
const edited = kept.replace('blue', 'gold')
const crlf = text => text.replaceAll('\n', '\r\n')
const contents = new Map([[file, kept]])
const mode = async path => (await stat(path)).mode & 0o777
const read = path => readFile(path, 'utf8')

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'frogit-workspace-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', [
    '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false',
    '-c', 'core.hooksPath=/dev/null', '-c', 'core.autocrlf=false', ...args,
  ], { cwd: root })
  git('init', '-q', '--template=')
  const css = join(root, file)
  await mkdir(dirname(css))
  await writeFile(css, base)
  await writeFile(join(root, 'index.html'), '<link rel="stylesheet" href="styles/shop.css">')
  git('add', '.')
  git('commit', '-qm', 'Base styles')
  await writeFile(css, crlf(edited))
  return { root, css, git }
}

test('Keep saves a private byte-exact backup and Undo preserves line endings and file mode', async t => {
  const { root, css } = await fixture(t)
  if (process.platform !== 'win32') await chmod(css, 0o751)
  const originalMode = await mode(css)
  const { writer, edits } = await project(root)
  assert.equal(edits.get(file).after, edited)
  const backup = await writer.keep(contents)
  assert.equal(dirname(backup), join(root, '.git', 'frogit'))
  assert.equal(await read(join(backup, file)), crlf(edited))
  if (process.platform !== 'win32') {
    assert.equal((await mode(backup)) & 0o077, 0)
    assert.equal((await mode(join(backup, file))) & 0o077, 0)
  }
  assert.equal(await read(css), crlf(kept))
  assert.equal(await mode(css), originalMode)
  await assert.rejects(writer.undo(backup + '-other'), /no longer current/i)
  assert.equal(await read(css), crlf(kept))
  await writer.undo(backup)
  assert.equal(await read(css), crlf(edited))
  assert.equal(await mode(css), originalMode)
  await assert.rejects(writer.undo(backup), /no longer current/i)
})

test('Undo leaves edits typed after Keep alone and retains the original backup', async t => {
  const { root, css } = await fixture(t)
  const { writer } = await project(root)
  const backup = await writer.keep(contents)
  const newer = crlf(kept.replace('blue', 'pink'))
  await writeFile(css, newer)
  await assert.rejects(writer.undo(backup), /changed/i)
  assert.equal(await read(css), newer)
  assert.equal(await read(join(backup, file)), crlf(edited))
})

test('staging after review stops a pending Keep and disables it in a fresh review', async t => {
  const { root, css, git } = await fixture(t)
  const { writer } = await project(root)
  git('add', file)
  const staged = git('show', ':' + file)
  await assert.rejects(writer.keep(contents), /staged/i)
  assert.match((await project(root)).writer.reason, /staged/i)
  assert.deepEqual(git('show', ':' + file), staged)
  assert.equal(await read(css), crlf(edited))
})

test('a new commit invalidates the open review and comparing an old base stays read-only', async t => {
  const { root, css, git } = await fixture(t)
  const { writer } = await project(root)
  git('commit', '--allow-empty', '-qm', 'New revision')
  await assert.rejects(writer.keep(contents), /current commit|HEAD/i)
  assert.match((await project(root, { base: 'HEAD~1' })).writer.reason, /current commit|HEAD/i)
  assert.equal(await read(css), crlf(edited))
})

test('mixed line endings disable Keep', async t => {
  const { root, css } = await fixture(t)
  const mixed = edited.replace('\n', '\r\n')
  await writeFile(css, mixed)
  assert.match((await project(root)).writer.reason, /line endings/i)
  assert.equal(await read(css), mixed)
})

test('a hard link added after review prevents replacing either name', async t => {
  const { root, css } = await fixture(t)
  const { writer } = await project(root)
  const alias = join(root, 'other.css')
  await link(css, alias)
  await assert.rejects(writer.keep(contents), /changed/i)
  assert.equal(await read(css), crlf(edited))
  assert.equal(await read(alias), crlf(edited))
})

test('Keep rejects a parent replaced by a symlink even if the file bytes still match',
  { skip: process.platform === 'win32' }, async t => {
    const { root, css } = await fixture(t)
    const { writer } = await project(root)
    await rename(dirname(css), join(root, 'moved'))
    await symlink('moved', dirname(css), 'dir')
    await assert.rejects(writer.keep(contents), /changed/i)
    assert.equal(await read(join(root, 'moved', 'shop.css')), crlf(edited))
  })

test('Keep refuses an incomplete selection or an unavailable backup directory before writing', async t => {
  const { root, css } = await fixture(t)
  const { writer } = await project(root)
  await assert.rejects(writer.keep(new Map()), /incomplete/i)
  const obstacle = join(root, '.git', 'frogit')
  await writeFile(obstacle, 'leave this file alone', { flag: 'wx' })
  await assert.rejects(writer.keep(contents), /backup/i)
  assert.equal(await read(obstacle), 'leave this file alone')
  assert.equal(await read(css), crlf(edited))
})
