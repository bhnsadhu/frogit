import { isUtf8 } from 'node:buffer'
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

const sourceName = file => safeName(file) && /\.(css|html?)$/i.test(file)
const validText = bytes => bytes.length <= limit && isUtf8(bytes) && !bytes.includes(0)

function treeEntry(row) {
  const match = /^100(?:644|755) blob ([0-9a-f]+) +(\d+)\t(.+)$/.exec(row)
  if (!match || !safeName(match[3])) return null
  return { name: match[3], oid: match[1], size: +match[2] }
}

async function historyOf(root, base, count, files) {
  const log = await git(root, 'log', '--first-parent', '--no-show-signature', '--no-color',
    '--max-count=' + count, '--format=%H%x00%s%x00%cI', '-z', base, '--')
  const fields = log.toString().split('\0')
  const timeline = []
  const recent = new Map()
  for (let i = 0; i + 2 < fields.length; i += 3) {
    const [revision, subject, date] = fields.slice(i, i + 3)
    async function read(file) {
      if (!sourceName(file)) return null
      try {
        let entry = files.get(file)
        if (revision !== base) {
          const row = await git(root, '--literal-pathspecs', 'ls-tree', '-zl', revision, '--', file)
          entry = treeEntry(row.toString().split('\0')[0])
        }
        if (entry?.name !== file || entry.size > limit) return null
        // Most nearby commits share blobs. Bound the cache even for long histories.
        if (!recent.has(entry.oid)) {
          const bytes = await git(root, 'cat-file', 'blob', entry.oid)
          if (recent.size >= 16) recent.delete(recent.keys().next().value)
          recent.set(entry.oid, validText(bytes) ? bytes.toString() : null)
        }
        return recent.get(entry.oid)
      } catch {
        return null
      }
    }
    timeline.push({ revision, subject, date, read })
  }
  return timeline
}

export async function project(directory, { page = 'index.html', base = 'HEAD', history = 0 } = {}) {
  if (!Number.isInteger(history) || history < 0 || history > 100) {
    throw new Error('History must be an integer from 0 to 100.')
  }
  const root = await realpath(directory)
  if (!safeName(page) || !/\.html?$/i.test(page)) throw new Error('Choose a relative HTML page, such as public/index.html.')
  if (!/^[\w][\w./~^-]*$/.test(base)) throw new Error('Choose a Git branch, commit, or HEAD~1.')
  const prefix = (await git(root, 'rev-parse', '--show-prefix')).toString().trim()
  if (prefix) throw new Error('Run from the repository root and use --page for nested pages.')
  const revision = (await git(root, 'rev-parse', '--verify', base + '^{commit}')).toString().trim()
  const files = new Map()
  const entries = (await git(root, 'ls-tree', '-rzl', revision)).toString().split('\0')
  for (const row of entries) {
    const entry = treeEntry(row)
    if (entry) files.set(entry.name, entry)
  }
  if (!files.has(page)) throw new Error(page + ' is missing from the base commit. Set --page to a tracked HTML file.')
  const changes = (await git(root, 'diff', '--name-only', '--no-ext-diff', '--no-textconv',
    '--no-renames', '--diff-filter=M', '-z', revision, '--')).toString().split('\0').filter(Boolean)
  const snapshots = new Map()
  async function snapshot(file) {
    const old = files.get(file)
    if (!old || !sourceName(file)) return null
    if (old.size > limit) throw new Error('Keep source files below 1 MiB.')
    let at = root
    let info
    for (const part of file.split('/')) {
      at = join(at, part)
      info = await lstat(at)
      if (info.isSymbolicLink()) throw new Error('Only regular source files are supported.')
    }
    if (!info.isFile() || info.size > limit) throw new Error('Only regular source files up to 1 MiB are supported.')
    const b = await readFile(at)
    const a = await git(root, 'cat-file', 'blob', old.oid)
    if (!validText(a) || !validText(b)) throw new Error(file + ' must be UTF-8 text.')
    const before = a.toString()
    const after = before.includes('\r\n') ? b.toString() : b.toString().replaceAll('\r\n', '\n')
    return { before, after, original: capture(b, info) }
  }
  const edits = new Map()
  const originals = new Map()
  let skipped = 0
  for (const file of changes) {
    if (!files.has(file) || !sourceName(file)) { skipped++; continue }
    const record = await snapshot(file)
    snapshots.set(file, record)
    const { before, after, original } = record
    if (after !== before) {
      edits.set(file, { before, after })
      originals.set(file, original)
    }
  }
  if (!edits.size && !history) throw new Error('No changes in tracked CSS or HTML. Edit a committed file, or compare with --base HEAD~1.')
  const cache = new Map()
  async function asset(file) {
    const entry = files.get(file)
    if (!entry || entry.size > 8 * limit) return null
    if (!cache.has(file)) cache.set(file, git(root, 'cat-file', 'blob', entry.oid))
    return cache.get(file)
  }
  const writer = await workspace(root, revision, originals, git)
  const source = { name: basename(root), revision, page, edits, skipped, asset, writer }
  if (!history) return source
  const timeline = await historyOf(root, revision, history, files)
  async function working(file) {
    if (!sourceName(file) || !files.has(file)) return null
    if (!snapshots.has(file)) snapshots.set(file, snapshot(file).catch(() => null))
    return (await snapshots.get(file))?.after ?? null
  }
  async function writerFor(names) {
    const selected = new Map()
    for (const name of names) {
      const record = await snapshots.get(name)
      if (!record) throw new Error('Only reviewed working files can be saved.')
      selected.set(name, record.original)
    }
    if (!selected.size) throw new Error('Choose a reviewed working file.')
    return workspace(root, revision, selected, git)
  }
  return { ...source, timeline, working, writerFor }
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
