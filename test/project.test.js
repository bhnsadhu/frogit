import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { project, patchFor, verify, safeName } from '../src/project.js'

test('read staged and working edits and verify a partial patch without touching the checkout', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'frogit-case-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.autocrlf=false', ...args], { cwd })
  git('init', '-q', '--template=')
  const css = join(cwd, 'old page.css')
  await writeFile(join(cwd, 'index.html'), '<h1>Page</h1>')
  await writeFile(css, 'a{color:red}\nb{color:black}')
  git('add', '.')
  git('commit', '-qm', 'base')
  await assert.rejects(project(cwd), /No changes/)
  await writeFile(css, 'a{color:green}\nb{color:black}')
  git('add', '.')
  await writeFile(css, 'a{color:green}\nb{color:blue}')
  const snapshot = () => git('diff', 'HEAD')
  const before = snapshot()
  const index = await readFile(join(cwd, '.git/index'))
  const { edits, asset } = await project(cwd)
  assert.equal(edits.get('old page.css').after, 'a{color:green}\nb{color:blue}')
  assert.equal(String(await asset('index.html')), '<h1>Page</h1>')
  assert.equal(await asset('.git/config'), null)
  const pick = new Map([['old page.css', 'a{color:green}\nb{color:black}']])
  const patch = patchFor(edits, pick)
  assert(!patch.includes('blue'))
  await verify(edits, pick, patch)
  await assert.rejects(verify(edits, pick, patch.replace('green', 'pink')))
  assert.deepEqual(snapshot(), before)
  assert.deepEqual(await readFile(join(cwd, '.git/index')), index)
})

test('disallow hidden and nonportable inputs', () => {
  for (const f of ['.git/index','dir/../app.css','/index.html','dir/','x\\file','data\n.css','C:foo']) assert(!safeName(f))
  assert(safeName('web/über cool.css'))
})
