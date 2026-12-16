#!/usr/bin/env node
import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import pkg from '../package.json' with { type: 'json' }
import { example } from '../src/demo.js'
import { project } from '../src/project.js'
import { serve } from '../src/server.js'

const help = `Frogit lets you pick edits on a page and save just those changes.

  frogit [directory] [options]
  frogit demo [--no-open]

Ask your agent to edit tracked HTML or CSS and pause before staging or
committing. Run Frogit from the repository root or pass its path.

Click edits to preview them. Keep selected backs up every reviewed file
in your local Git directory, then writes only your checked picks to disk.
Click Undo in the same session to bring back all the other edits.

Keep selected requires a comparison with HEAD and no staged changes in
the reviewed files. You can also download a Git patch without saving.

The demo simulates Keep selected and Undo in a 1080 × 680 preview.
Use ./demo for a project folder named demo.

  --base <revision>   Compare with this Git revision (default HEAD)
  --page <file>       HTML file relative to the root (default index.html)
  --width <pixels>    Viewport width (default 1200)
  --height <pixels>   Viewport height (default 800)
  --no-open           Print the private URL without opening a browser tab
  -h, --help          Show this help
  -v, --version       Print the installed version

  frogit --base HEAD~1 --page public/index.html
  frogit ./shop --width 390 --height 844 --no-open`

function openTab(url) {
  const [command, ...args] = process.platform === 'darwin' ? ['open', url] :
    process.platform === 'win32' ? ['rundll32.exe', 'url.dll,FileProtocolHandler', url] :
    ['xdg-open', url]
  const child = execFile(command, args, { windowsHide: true }, error => {
    if (error) console.error('Could not open a browser tab. Open the link above to review your changes.')
  })
  child.stdin.end()
  child.stdout.unref()
  child.stderr.unref()
  child.unref()
}

function fail(error) {
  process.exitCode = 1
  console.error('frogit: ' + error.message)
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      'no-open': { type: 'boolean' },
      base: { type: 'string' },
      page: { type: 'string' },
      width: { type: 'string' },
      height: { type: 'string' },
    },
  })
  if (values.help) return console.log(help)
  if (values.version) return console.log(pkg.version)
  if (positionals.length > 1) throw new Error('Pass one repository directory or run frogit demo.')
  const [directory = '.'] = positionals
  const demo = directory === 'demo'
  if (demo && (values.base !== undefined || values.page !== undefined)) {
    throw new Error('The demo uses a built-in page and base. Omit --page and --base.')
  }
  const width = values.width ?? (demo ? '1080' : '1200')
  const height = values.height ?? (demo ? '680' : '800')
  if (![width, height].every(v => /^\d+$/.test(v) && +v >= 240 && +v <= 2048) || width * height > 2600000) {
    throw new Error('Choose --width and --height from 240 to 2048 whole pixels, up to 2.6 megapixels in total.')
  }
  if (!demo && !(await stat(directory).catch(() => null))?.isDirectory()) {
    throw new Error('Choose an accessible repository directory. Run frogit --help for usage.')
  }
  const source = demo ? await example() : await project(directory, { base: values.base, page: values.page })
  const { launch } = await import('../src/render.js')
  const { review } = await import('../src/review.js')
  let browser, session, closing, stopped = false
  function closeBrowser() {
    if (browser) return closing ??= browser.close()
  }
  function stop() {
    stopped = true
    const cleanup = session ? session.close() : closeBrowser()
    cleanup?.catch(fail)
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)

  try {
    console.error('Rendering ' + source.page + ' at ' + width + ' × ' + height + '…')
    browser = await launch()
    if (stopped) return
    const result = await review(browser, source, {
      width: +width, height: +height,
      progress(done, total) {
        if (process.stderr.isTTY) {
          process.stderr.write('\rCaptured ' + done + '/' + total + ' views' + (done === total ? '\n' : ''))
        }
      },
    })
    if (stopped) return
    session = await serve({ ...result, onClose: closeBrowser })
    if (stopped) return await session.close()
    console.error('Open this private link to review changes. Press Ctrl+C to stop.')
    console.log(session.url)
    if (!values['no-open']) openTab(session.url)
  } catch (error) {
    if (session) await session.close()
    if (!stopped) throw error
  } finally {
    if (!session) await closeBrowser()
  }
}

main().catch(fail)
