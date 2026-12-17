import { isUtf8 } from 'node:buffer'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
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
const componentName = file => safeName(file) && /\.(tsx|jsx|m?js)$/i.test(file)
const validText = bytes => bytes.length <= limit && isUtf8(bytes) && !bytes.includes(0)

export function appAddress(value) {
  const url = typeof value === 'string' && URL.parse(value)
  if (!url || url.protocol !== 'http:' || url.username || url.password ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('Use an HTTP URL for a trusted local app, such as --url http://localhost:3000.')
  }
  return url.href
}

function treeEntry(row) {
  const match = /^100(?:644|755) blob ([0-9a-f]+) +(\d+)\t(.+)$/.exec(row)
  if (!match || !safeName(match[3])) return null
  return { name: match[3], oid: match[1], size: +match[2] }
}

async function historyOf(root, base, count, files, accepts) {
  const log = await git(root, 'log', '--first-parent', '--no-show-signature', '--no-color',
    '--max-count=' + count, '--format=%H%x00%s%x00%cI', '-z', base, '--')
  const fields = log.toString().split('\0')
  const timeline = []
  const recent = new Map()
  for (let i = 0; i + 2 < fields.length; i += 3) {
    const [revision, subject, date] = fields.slice(i, i + 3)
    // One tree lookup covers the component and all its matched stylesheets.
    // Remember missing paths too, since many nearby targets share a file.
    const entries = new Map()
    async function readMany(names) {
      const requested = [...new Set(names)].filter(accepts)
      const result = new Map()
      if (revision !== base) {
        const missing = requested.filter(name => !entries.has(name))
        for (let i = 0; i < missing.length; i += 32) {
          const batch = missing.slice(i, i + 32)
          const rows = await git(root, '--literal-pathspecs', 'ls-tree', '-zl', revision, '--', ...batch)
          for (const name of batch) entries.set(name, null)
          for (const row of rows.toString().split('\0')) {
            const entry = treeEntry(row)
            if (entry && batch.includes(entry.name)) entries.set(entry.name, entry)
          }
        }
      }
      for (const file of requested) {
        const entry = (revision === base ? files : entries).get(file)
        if (!entry || entry.size > limit) continue
        if (!recent.has(entry.oid)) {
          const bytes = await git(root, 'cat-file', 'blob', entry.oid)
          if (recent.size >= 32) recent.delete(recent.keys().next().value)
          recent.set(entry.oid, validText(bytes) ? bytes.toString() : null)
        }
        const value = recent.get(entry.oid)
        if (value != null) result.set(file, value)
      }
      return result
    }
    async function read(file) {
      try { return (await readMany([file])).get(file) ?? null }
      catch { return null }
    }
    timeline.push({ revision, subject, date, read, readMany })
  }
  return timeline
}

export async function project(directory, { page, base = 'HEAD', history = 0, url } = {}) {
  if (!Number.isInteger(history) || history < 0 || history > 100) {
    throw new Error('History must be an integer from 0 to 100.')
  }
  const root = await realpath(directory)
  const app = url !== undefined
  if (app) {
    url = appAddress(url)
    if (!history || base !== 'HEAD') throw new Error('Use --url for element history without --review or --base.')
    if (page !== undefined && !componentName(page)) throw new Error('With --url, use --page to select a tracked JSX or TSX component.')
  } else {
    page ??= 'index.html'
    if (componentName(page)) throw new Error('Start your React or Next.js app and add --url http://localhost:3000.')
    if (!safeName(page) || !/\.html?$/i.test(page)) throw new Error('Choose a relative HTML page, such as public/index.html.')
  }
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
  const components = app && [...files.keys()].filter(name => componentName(name) && (!page || page === name))
  if (app && !components.length) throw new Error('No matching tracked React files. Check --page or commit the component first.')
  if (!app && !files.has(page)) throw new Error(page + ' is missing from the base commit. Set --page to a tracked HTML file or use --url http://localhost:3000 for React or Next.js.')
  const matchedStyles = new Set()
  const accepts = app ? file => matchedStyles.has(file) || (componentName(file) && (!page || page === file)) : sourceName
  const readable = file => accepts(file) || (app && safeName(file) && /\.css$/i.test(file))
  const changes = app ? [] : (await git(root, 'diff', '--name-only', '--no-ext-diff', '--no-textconv',
    '--no-renames', '--diff-filter=M', '-z', revision, '--')).toString().split('\0').filter(Boolean)
  const snapshots = new Map()
  async function snapshot(file) {
    const old = files.get(file)
    if (!old || !readable(file)) return null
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
    if (app) {
      if (!validText(b)) return null
      return { after: b.toString(), original: capture(b, info) }
    }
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
  const writer = app ? undefined : await workspace(root, revision, originals, git)
  const source = { name: basename(root), revision, page, edits, skipped, asset, writer }
  if (!history) return source
  if (app) {
    const styles = [...files.keys()].filter(f => /\.css$/i.test(f))
    const paths = new Map()
    // The dev server can use the caller's path (e.g. /var) or its real path
    // (/private/var). Both must map to the same preselected Git entry.
    for (const dir of new Set([root, resolve(directory)])) {
      for (const name of styles) paths.set(join(dir, name).replaceAll('\\', '/'), name)
    }
    Object.assign(source, { url, components, styles,
      // Browser paths can only identify a tracked stylesheet already captured
      // by working(). Never read the path supplied by the application.
      viteStyle: id => paths.get(id),
      matchStyle(name) {
        if (snapshots.has(name) && /\.css$/i.test(name)) matchedStyles.add(name)
      },
    })
  }
  const timeline = await historyOf(root, revision, history, files, accepts)
  async function working(file) {
    if (!readable(file) || !files.has(file)) return null
    if (!snapshots.has(file)) snapshots.set(file, snapshot(file).catch(() => null))
    return (await snapshots.get(file))?.after ?? null
  }
  async function writerFor(names, component) {
    const selected = new Map()
    for (const name of names) {
      const record = await snapshots.get(name)
      if (!record || !accepts(name)) throw new Error('Only reviewed working files can be saved.')
      selected.set(name, record.original)
    }
    if (!selected.size) throw new Error('Choose a reviewed working file.')
    const guards = new Map()
    if (app && component && !selected.has(component)) {
      const snapshot = await snapshots.get(component)
      if (!snapshot) throw new Error('Missing component snapshot.')
      guards.set(component, snapshot.original)
    }
    return workspace(root, revision, selected, git, guards)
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
