import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import pkg from '../package.json' with { type: 'json' }

const bin = fileURLToPath(new URL('../bin/frogit.js', import.meta.url))

function cli(...args) {
  const result = spawnSync(process.execPath, [bin, ...args], {
    cwd: import.meta.dirname,
    encoding: 'utf8',
    timeout: 5000,
    env: { ...process.env, PATH: '', FROGIT_CHROME: bin + '.missing' },
  })
  assert.ifError(result.error)
  return result
}

test('help describes both commands, the defaults and a nested page', () => {
  const result = cli('--help')
  assert.equal(result.status, 0)
  assert.equal(result.stderr, '')
  assert.match(result.stdout, /frogit demo/)
  assert.match(result.stdout, /--base HEAD~1 --page public\/index.html/)
  assert.match(result.stdout, /--no-open/)
  assert.match(result.stdout, /--url http:\/\/localhost:3000/)
  assert.match(result.stdout, /1200/)
  assert.match(result.stdout, /800/)
})

test('version matches the installed package', () => {
  const result = cli('-v')
  assert.equal(result.status, 0)
  assert.equal(result.stderr, '')
  assert.equal(result.stdout.trim(), pkg.version)
})

test('argument errors are actionable and produce no review link', () => {
  for (const [args, reason] of [
    [['--unknown'], /unknown/i],
    [['--page'], /--page/],
    [['one', 'two'], /one repository/],
    [['demo', '--page', 'index.html'], /built-in/],
    [['demo', '--url', 'http://localhost:3000'], /built-in/],
    [['--url', 'http://localhost:3000', '--review'], /without --review/],
    [['--url', 'http://localhost:3000', '--base', 'HEAD'], /without --review/],
    [['--url', 'http://example.org/'], /local app/],
    [['--url', 'file:///tmp/test'], /local app/],
    [['--url', 'http://localhost:3000', '--page', '../App.tsx'], /tracked JSX/],
    [['--page', 'src/App.tsx'], /--url/],
    [['--base', 'HEAD~1', 'demo'], /built-in/],
    [['demo', '--width', '390.5'], /width/],
    [['--height=0'], /height/],
    [['--width', '2048', '--height', '2048'], /megapixels/],
    [[bin, '--page', 'shop/index.html', '--base', 'HEAD~1', '--no-open'], /directory/],
    [['--page', '../index.html'], /relative HTML/],
    [['--base=--help'], /Git branch/],
  ]) {
    const { status, stdout, stderr } = cli(...args)
    assert.equal(status, 1, args.join(' '))
    assert.equal(stdout, '')
    assert.match(stderr, /^frogit: /)
    assert.match(stderr, reason)
    assert.doesNotMatch(stderr, /\n\s+at /)
  }
})
