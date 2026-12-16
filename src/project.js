import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { capture, workspace } from './workspace.js'
import { createTwoFilesPatch } from 'diff'

const run = promisify(execFile)
const limit = 1024 * 1024
const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_OPTIONAL_LOCKS: '0',
  GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: '' }

async function git(cwd, ...args) {
  try {
    const { stdout } = await run('git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args],
      { cwd, env, maxBuffer: 16 * limit, encoding: 'buffer', timeout: 12000 })
    return stdout
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Install Git and check the project folder.')
    throw new Error('Git could not read the project. Run from a trusted repository with a first commit.')
  }
}

export function safeName(file) {
  return typeof file === 'string' && file.length < 700 &&
    file.split('/').every(part => part && !/^[.]|[\x00-\x1f\x7f\\:"<>|?*]|[. ]$/.test(part))
}

export async function project(directory, { page = 'index.html', base = 'HEAD' } = {}) {
  const root = await realpath(directory)
  if (!safeName(page) || !/\.html?$/i.test(page)) throw new Error('Choose a relative HTML page, such as public/index.html.')
  if (!/^[\w][\w./~^-]*$/.test(base)) throw new Error('Choose a Git branch, commit, or HEAD~1.')
  const prefix = (await git(root, 'rev-parse', '--show-prefix')).toString().trim()
  if (prefix) throw new Error('Run from the repository root and use --page for nested pages.')
  const revision = (await git(root, 'rev-parse', '--verify', base + '^{commit}')).toString().trim()
  const files = new Map()
  const entries = (await git(root, 'ls-tree', '-rzl', revision)).toString().split('\0')
  for (const row of entries) {
    const match = /^100(?:644|755) blob ([0-9a-f]+) +(\d+)\t(.+)$/.exec(row)
    if (match && safeName(match[3])) files.set(match[3], { oid: match[1], size: +match[2] })
  }
  if (!files.has(page)) throw new Error(page + ' is missing from the base commit. Set --page to a tracked HTML file.')
  const changes = (await git(root, 'diff', '--name-only', '--no-ext-diff', '--no-textconv',
    '--no-renames', '--diff-filter=M', '-z', revision, '--')).toString().split('\0').filter(Boolean)
  const edits = new Map()
  const originals = new Map()
  let skipped = 0
  for (const file of changes) {
    if (!files.has(file) || !/\.(css|html?)$/i.test(file)) { skipped++; continue }
    let at = root
    for (const part of file.split('/')) {
      at = join(at, part)
      const info = await lstat(at)
      if (info.isSymbolicLink() || info.size > limit) throw new Error('Only regular source files up to 1 MiB are supported.')
    }
    const old = files.get(file)
    if (old.size > limit) throw new Error('Keep source files below 1 MiB.')
    const a = await git(root, 'cat-file', 'blob', old.oid)
    const info = await lstat(at)
    if (!info.isFile()) throw new Error('Only regular source files are supported.')
    const b = await readFile(at)
    if (!a.equals(Buffer.from(a.toString())) || !b.equals(Buffer.from(b.toString())) || a.includes(0) || b.includes(0)) {
      throw new Error(file + ' must be UTF-8 text.')
    }
    const before = a.toString()
    const after = before.includes('\r\n') ? b.toString() : b.toString().replaceAll('\r\n', '\n')
    if (after !== before) {
      edits.set(file, { before, after })
      originals.set(file, capture(b, info))
    }
  }
  if (!edits.size) throw new Error('No changes in tracked CSS or HTML. Edit a committed file, or compare with --base HEAD~1.')
  const cache = new Map()
  async function asset(file) {
    const entry = files.get(file)
    if (!entry || entry.size > 8 * limit) return null
    if (!cache.has(file)) cache.set(file, git(root, 'cat-file', 'blob', entry.oid))
    return cache.get(file)
  }
  const writer = await workspace(root, revision, originals, git)
  return { name: basename(root), revision, page, edits, skipped, asset, writer }
}

export function patchFor(edits, contents) {
  let patch = ''
  for (const [file, { before }] of edits) {
    const after = contents.get(file)
    if (after === undefined || before === after) continue
    const diff = createTwoFilesPatch('a/' + file, 'b/' + file, before, after, '', '', { context: 3 })
    patch += 'diff --git a/' + file + ' b/' + file + '\n' + diff.slice(diff.indexOf('--- '))
  }
  return patch
}

// Verify against the captured base in a separate directory. Never touch the index.
export async function verify(edits, contents, patch) {
  if (!patch) throw new Error('Select at least one changed region.')
  const folder = await mkdtemp(join(tmpdir(), 'frogit-check-'))
  try {
    for (const [file, { before }] of edits) {
      if (!safeName(file)) throw new Error('Unsupported file path.')
      await mkdir(join(folder, ...file.split('/').slice(0, -1)), { recursive: true })
      await writeFile(join(folder, file), before, { flag: 'wx' })
    }
    const input = join(folder, '.selection.patch')
    await writeFile(input, patch, { flag: 'wx' })
    for (const args of [['--check'], []]) {
      await run('git', ['apply', '--no-index', '--whitespace=nowarn', ...args, input], { cwd: folder, env, timeout: 10000 })
    }
    for (const [file, text] of contents) {
      if (await readFile(join(folder, file), 'utf8') !== text) throw new Error('Mismatched patch')
    }
  } catch {
    throw new Error('This selection could not be verified against its base. Try keeping related edits together.')
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}
