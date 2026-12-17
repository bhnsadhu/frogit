import { randomUUID } from 'node:crypto'
import { chmod, lstat, mkdir, mkdtemp, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

// Only these messages may cross the private viewer's API boundary.
export class WorkspaceError extends Error {}

const stale = 'Your files changed since the review. Start Frogit again to see the latest edits.'

// Keep byte-exact originals separate from the LF-normalized comparison.
export function capture(bytes, info) {
  const text = bytes.toString()
  const crlf = text.includes('\r\n')
  const mixed = crlf && /(^|[^\r])\n/.test(text)
  return { bytes, mode: info.mode & 0o777, mixed, crlf }
}

async function checkFile(root, name, expected) {
  let path = root
  try {
    if (await realpath(root) !== root) throw new Error()
    const parts = name.split('/')
    for (const part of parts.slice(0, -1)) {
      path = join(path, part)
      if (!(await lstat(path)).isDirectory()) throw new Error()
    }
    path = join(path, parts.at(-1))
    const stat = await lstat(path)
    if (!stat.isFile() || stat.nlink !== 1 || (stat.mode & 0o7777) !== expected.mode ||
        stat.size !== expected.bytes.length || !(await readFile(path)).equals(expected.bytes)) throw new Error()
  } catch {
    throw new WorkspaceError(stale)
  }
}

async function saveBackup(dir, files) {
  const parent = join(dir, 'frogit')
  try {
    await mkdir(parent, { mode: 0o700 })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  if (!(await lstat(parent)).isDirectory() || await realpath(parent) !== parent) throw new Error()
  const folder = await mkdtemp(join(parent, 'before-'))
  for (const [name, { bytes }] of files) {
    const file = join(folder, name)
    await mkdir(dirname(file), { recursive: true, mode: 0o700 })
    await writeFile(file, bytes, { flag: 'wx', mode: 0o600, flush: true })
    if (!(await readFile(file)).equals(bytes)) throw new Error()
  }
  return folder
}

// Prepare all replacements before changing any path. Each rename is atomic on
// its own filesystem. A failure midway rolls back only our own unchanged output.
async function replace(root, from, to, validate, backup) {
  const pending = new Map()
  const done = []
  try {
    for (const [name, target] of to) {
      if (target.bytes.equals(from.get(name).bytes)) continue
      const temp = join(dirname(join(root, name)), '.frogit-' + randomUUID())
      await writeFile(temp, target.bytes, { flag: 'wx', mode: 0o600, flush: true })
      pending.set(name, temp)
      await chmod(temp, target.mode)
    }
    await validate(from)
    for (const [name, temp] of pending) {
      await checkFile(root, name, from.get(name))
      await rename(temp, join(root, name))
      pending.delete(name)
      done.push(name)
    }
    await validate(to)
  } catch (error) {
    let incomplete = false
    for (const name of done.reverse()) {
      try {
        const dest = join(root, name)
        const temp = join(dirname(dest), '.frogit-' + randomUUID())
        const original = from.get(name)
        await checkFile(root, name, to.get(name))
        await writeFile(temp, original.bytes, { flag: 'wx', mode: 0o600, flush: true })
        pending.set(name, temp)
        await chmod(temp, original.mode)
        await checkFile(root, name, to.get(name))
        await rename(temp, dest)
        pending.delete(name)
      } catch { incomplete = true }
    }
    if (incomplete) throw new WorkspaceError('Some files changed during saving. Check your work before continuing. Original files are in ' + backup)
    if (error instanceof WorkspaceError) throw error
    throw new WorkspaceError('Could not update the files. Check folder permissions and free space.')
  } finally {
    for (const temp of pending.values()) await unlink(temp).catch(() => {})
  }
}

export async function workspace(root, revision, originals, git, guards = new Map()) {
  const gitDir = async () => resolve((await git(root, 'rev-parse', '--absolute-git-dir')).toString().trimEnd())
  const dir = await gitDir()
  let current
  async function validate(files) {
    if (await gitDir() !== dir || await realpath(dir) !== dir ||
        (await git(root, 'rev-parse', 'HEAD')).toString().trim() !== revision) {
      throw new WorkspaceError('Keep requires the current commit. Run Frogit again against HEAD or download the patch.')
    }
    const staged = await git(root, 'diff', '--cached', '--name-only', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', revision, '--')
    if (staged.toString().split('\0').some(name => files.has(name))) {
      throw new WorkspaceError('A reviewed file has staged changes. Download the patch or start a new review after unstaging it.')
    }
    // A CSS-only save still depends on the component that identified it.
    if (files === originals && !current) {
      for (const [name, file] of guards) await checkFile(root, name, file)
    }
    for (const [name, file] of files) {
      if (file.mixed) throw new WorkspaceError('Mixed line endings in a reviewed file. Download the patch instead.')
      await checkFile(root, name, file)
    }
  }
  try {
    await validate(originals)
  } catch (error) {
    return { reason: error instanceof WorkspaceError ? error.message : 'Could not check the working tree. Patch export is available.' }
  }

  return {
    async keep(contents) {
      if (current) throw new WorkspaceError('Already saved. Refresh the page to undo.')
      await validate(originals)
      const next = new Map()
      for (const [name, file] of originals) {
        const text = contents.get(name)
        if (typeof text !== 'string') throw new WorkspaceError('Incomplete selection.')
        const bytes = Buffer.from(file.crlf ? text.replace(/\r?\n/g, '\r\n') : text.replaceAll('\r\n', '\n'))
        next.set(name, { ...file, bytes })
      }
      let backup
      try {
        backup = await saveBackup(dir, originals)
      } catch {
        throw new WorkspaceError('Could not save a backup in the Git directory. Your files are unchanged.')
      }
      await replace(root, originals, next, validate, backup)
      current = { next, backup }
      return backup
    },
    async undo(backup) {
      if (!current || current.backup !== backup) throw new WorkspaceError('This save is no longer current. Refresh the page.')
      await validate(current.next)
      await replace(root, current.next, originals, validate, backup)
      current = undefined
    },
  }
}
