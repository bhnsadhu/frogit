#!/usr/bin/env node
import { execFile } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import pkg from '../package.json' with { type: 'json' }
import { example } from '../src/demo.js'
import { project } from '../src/project.js'
import { serve } from '../src/server.js'

const help = `Frogit shows past versions of an element on your current page.

  frogit [directory] [options]
  frogit demo [--no-open]

Click an element, compare versions and select View changes to see
the source diff. Choose Use this version to save.
Frogit restores matching styles and simple text, leaving other edits
in place. Undo works in the running session. Backups stay in your
local Git directory. The Learnathon demo changes only the preview.

Start a trusted React or Next.js app and pass its local route with
--url. Frogit runs the current app in a fresh browser and previews
JSX classes (including Tailwind), inline styles, text, simple CSS
Modules and matching Vite styles. Check shared styles before saving.
Without --url, Frogit reads tracked HTML and CSS with scripts off.
Pause other writers before saving. Staged files stay read-only.

  --history <count>   Search 1–100 first-parent commits (default 20)
  --review            Pick which pending HTML and CSS edits to keep
  --base <revision>   Compare with this Git revision (default HEAD)
  --url <url>         Local HTTP route of your running React or Next.js app
  --page <file>       HTML file (default index.html) or, with --url, an
                      optional JSX/TSX file to narrow the search
  --width <pixels>    Viewport width (default 1200)
  --height <pixels>   Viewport height (default 800)
  --no-open           Print the private URL without opening a browser tab
  -h, --help          Show this help
  -v, --version       Print the installed version

  frogit --url http://localhost:3000
  frogit --url http://localhost:5173/shop --page src/Nav.tsx
  frogit --review --base HEAD~1 --page public/index.html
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
      review: { type: 'boolean' },
      history: { type: 'string' },
      base: { type: 'string' },
      page: { type: 'string' },
      url: { type: 'string' },
      width: { type: 'string' },
      height: { type: 'string' },
    },
  })
  if (values.help) return console.log(help)
  if (values.version) return console.log(pkg.version)
  if (positionals.length > 1) throw new Error('Pass one repository directory or run frogit demo.')
  const [directory = '.'] = positionals
  const demo = directory === 'demo'
  if (demo && (values.base !== undefined || values.page !== undefined || values.url !== undefined)) {
    throw new Error('The demo uses a built-in page and base. Omit --page, --url and --base.')
  }
  const width = values.width ?? (demo ? '1080' : '1200')
  const height = values.height ?? (demo ? '680' : '800')
  if (![width, height].every(v => /^\d+$/.test(v) && +v >= 240 && +v <= 2048) || width * height > 2600000) {
    throw new Error('Choose --width and --height from 240 to 2048 whole pixels, up to 2.6 megapixels in total.')
  }
  if (!demo && !(await stat(directory).catch(() => null))?.isDirectory()) {
    throw new Error('Choose an accessible repository directory. Run frogit --help for usage.')
  }
  const history = values.history ?? '20'
  if (!/^\d+$/.test(history) || +history < 1 || +history > 100) throw new Error('Choose a history size from 1 to 100.')
  const reviewing = values.review || values.base !== undefined
  if (reviewing && values.url !== undefined) throw new Error('Use --url without --review or --base.')
  const options = { base: values.base, page: values.page, url: values.url, history: reviewing ? 0 : +history }
  const practice = demo && !reviewing
  const source = practice ? JSON.parse(await readFile(new URL('../examples/learnathon/versions.json', import.meta.url))) :
    demo ? await example() : await project(directory, options)
  const { launch } = await import('../src/render.js')
  const { review } = await import('../src/review.js')
  const { historyReview } = await import('../src/history.js')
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
    if (!practice) {
      const label = source.url ? 'your local app with scripts enabled' : source.page
      console.error('Rendering ' + label + ' at ' + width + ' × ' + height + '…')
      browser = await launch()
    }
    if (stopped) return
    const result = practice ? { model: source } : await (reviewing ? review : historyReview)(browser, source, {
      width: +width, height: +height,
      progress(done, total) {
        if (process.stderr.isTTY) {
          process.stderr.write('\rCaptured ' + done + '/' + total + ' views' + (done === total ? '\n' : ''))
        }
      },
    })
    if (stopped) return
    if (!practice && !reviewing) {
      result.model.canRestart = true
      result.restart = async () => historyReview(browser,
        await project(directory, options), { width: +width, height: +height })
    }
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
