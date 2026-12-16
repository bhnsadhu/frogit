import assert from 'node:assert/strict'
import { lstat, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { capture, workspace } from '../src/workspace.js'

test('a late Git state change after both replacements rolls back only the untouched output', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'frogit-rollback-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const originals = new Map()
  for (const name of ['page.css', 'index.html']) {
    const file = join(root, name)
    await writeFile(file, 'edited')
    originals.set(name, capture(await readFile(file), await lstat(file)))
  }
  // Simulate an editor saving while the last validation reads the Git revision.
  const git = async (_, action, arg) => {
    if (arg === '--absolute-git-dir') return root
    if (action === 'diff') return ''
    if (await readFile(join(root, 'index.html'), 'utf8') === 'picked') {
      await writeFile(join(root, 'index.html'), 'new typing')
      return 'newer'
    }
    return 'base'
  }
  const writer = await workspace(root, 'base', originals, git)
  const selected = new Map([['page.css', 'picked'], ['index.html', 'picked']])
  await assert.rejects(writer.keep(selected), /Original files are in/)
  assert.equal(await readFile(join(root, 'index.html'), 'utf8'), 'new typing')
  assert.equal(await readFile(join(root, 'page.css'), 'utf8'), 'edited')
  const [backup] = await readdir(join(root, 'frogit'))
  assert.equal(await readFile(join(root, 'frogit', backup, 'index.html'), 'utf8'), 'edited')
  assert.deepEqual((await readdir(root)).sort(), ['frogit', 'index.html', 'page.css'])
})
