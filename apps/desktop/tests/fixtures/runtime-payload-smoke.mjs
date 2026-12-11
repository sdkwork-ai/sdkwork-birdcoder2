/** Exercise filtered Desktop native and HTML dependencies under its Electron Node runtime. */

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkPnpm } from './pnpm-smoke.mjs'

const runtime = process.argv[2]
assert.ok(runtime, 'Pass the filtered resources/dsh directory')
const root = resolve(runtime)
const descriptor = JSON.parse(readFileSync(join(root, 'desktop-runtime.json'), 'utf8'))
assert.equal(process.versions.node, descriptor.release.nodeVersion, 'Run with the Electron Node runtime version')
assert.equal(process.platform, descriptor.platform)
assert.equal(process.arch, descriptor.arch)
const resourcesRuntime = process.argv[3] ?? join(dirname(root), 'runtime')
const requireRuntime = createRequire(join(root, 'package.json'))
const scratch = mkdtempSync(join(tmpdir(), 'dsh-runtime-payload-'))

/** Spawn only a fixed Node program and await the terminal's drained exit event. */
async function checkPty() {
  const pty = requireRuntime('node-pty')
  const script = join(scratch, 'pty.cjs')
  writeFileSync(script, "process.stdout.write('runtime-payload-pty-ok\\n')\n", { flag: 'wx', mode: 0o600 })
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => (
    /^(?:path|systemroot|windir|comspec|ELECTRON_RUN_AS_NODE)$/iu.test(name)
  )))
  Object.assign(env, { HOME: scratch, USERPROFILE: scratch, TMP: scratch, TEMP: scratch, TMPDIR: scratch })
  env.DSH_DESKTOP_NODE_EXECUTABLE = process.execPath
  env.PATH = `${join(resourcesRuntime, 'bin')}${delimiter}${env.PATH ?? env.Path ?? ''}`
  // A Windows GUI executable needs a console-owning shell when launched inside ConPTY.
  const executable = process.platform === 'win32' ? process.env.ComSpec : process.execPath
  const args = process.platform === 'win32' ? ['/d', '/c', 'node', script] : [script]
  // Mirror the product's Windows allocation: the console host node-pty ships.
  const terminal = pty.spawn(executable, args, {
    cwd: scratch, env, cols: 80, rows: 24,
    ...(process.platform === 'win32' ? { useConptyDll: true } : {}),
  })
  let output = ''
  let exited = false
  let timedOut = false
  let exitSubscription
  const exit = new Promise(resolveExit => {
    exitSubscription = terminal.onExit(event => {
      exited = true
      resolveExit(event)
    })
  })
  const dataSubscription = terminal.onData(data => { output += data })
  let timer
  try {
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true
        reject(new Error('Packaged PTY did not exit within 45 seconds'))
      }, 45_000)
    })
    const result = await Promise.race([exit, deadline])
    assert.equal(timedOut, false)
    assert.ok(result.signal === undefined || result.signal === 0, 'PTY exited without a signal')
    assert.equal(result.exitCode, 0)
    assert.match(output, /runtime-payload-pty-ok/u)
  } finally {
    clearTimeout(timer)
    dataSubscription.dispose()
    try {
      // node-pty's Windows natural-exit event closes output but leaves its ConPTY worker owned by kill().
      if (!exited || process.platform === 'win32') terminal.kill()
      await exit
    } finally {
      exitSubscription.dispose()
    }
  }
}

/** The packaged session lock exercises the prebuilt flock addon where the platform ships one. */
async function checkFlock() {
  const { tryLockExclusive } = requireRuntime('@deepseek-ai/node-addon-system/flock')
  const file = join(scratch, 'session.lock')
  const fd = openSync(file, 'a+', 0o600)
  try {
    if (process.platform === 'win32') {
      // Windows ships no flock addon; the entry must still load and report the platform gap.
      await assert.rejects(tryLockExclusive(fd), { code: 'ERR_FLOCK_UNSUPPORTED_PLATFORM' })
    } else {
      await tryLockExclusive(fd)
    }
  } finally {
    closeSync(fd)
  }
}

/** The packaged Linux launcher must sit on the unpacked tree, where an executable can be spawned. */
function checkLandlockLauncher() {
  const { launcherPath } = requireRuntime('@deepseek-ai/node-addon-system/landlock-run')
  const launcher = launcherPath()
  assert.ok(!launcher.split(/[\\/]/u).includes('app.asar'), `packaged launcher stays inside the archive: ${launcher}`)
  assert.ok(existsSync(launcher), `packaged launcher is missing: ${launcher}`)
}

/** Exercise grep and glob operations with the search tool's resolved native executable. */
async function checkSearch() {
  const { resolveRgPath } = await import(pathToFileURL(requireRuntime.resolve('@deepseek-ai/dsh-tool-fs-search')).href)
  const executable = await resolveRgPath()
  const name = 'ripgrep-smoke.txt'
  const marker = 'desktop-ripgrep-smoke'
  writeFileSync(join(scratch, name), `${marker}\n`, { flag: 'wx', mode: 0o600 })
  const run = args => execFileSync(executable, ['--no-config', ...args], {
    cwd: scratch, encoding: 'utf8', timeout: 45_000, windowsHide: true,
    env: Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(?:systemroot|windir)$/iu.test(name))),
  }).trim().replaceAll('\\', '/')
  assert.equal(run(['--no-heading', '--no-filename', '--line-number', '--fixed-strings', '--', marker, name]), `1:${marker}`)
  assert.equal(run(['--files', '--glob', name, '.']), `./${name}`)
}

/** Resolve one system function through Koffi's packaged native module. */
function checkKoffi() {
  const koffi = requireRuntime('koffi')
  const library = koffi.load(process.platform === 'win32' ? 'kernel32.dll' : null)
  try {
    const getPid = process.platform === 'win32'
      ? library.func('uint32_t __stdcall GetCurrentProcessId(void)')
      : library.func('int getpid(void)')
    assert.equal(getPid(), process.pid)
  } finally {
    library.unload()
  }
}

/** Encode and decode a pixel through the packaged libvips binary. */
async function checkSharp() {
  if (process.platform === 'linux') {
    // FORK DIVERGENCE (Linux desktop): the prebuilt sharp bundle statically links glib,
    // and an Electron process re-exports the system glib, so `g_object_unref` binds to
    // the system copy and the first decode crashes the whole process. The Host refuses
    // sharp under Electron on Linux (plugins/dsh-im image-input.mjs) and image work
    // belongs to the bundled plain Node runtime, so probe the same prebuilt there.
    const node = join(resourcesRuntime, 'primary-runtime', 'dependencies', 'node', 'bin', 'node')
    const probe = `
      const sharp = require('node:module').createRequire(${JSON.stringify(join(root, 'package.json'))})('sharp');
      const pixel = Buffer.from([17, 103, 231]);
      const run = async () => {
        const png = await sharp(pixel, { raw: { width: 1, height: 1, channels: 3 } }).png().toBuffer();
        const decoded = await sharp(png).raw().toBuffer({ resolveWithObject: true });
        if (decoded.info.width !== 1 || decoded.info.height !== 1 || decoded.info.channels !== 3
          || Buffer.compare(decoded.data, pixel) !== 0) throw new Error('runtime payload: sharp pixel mismatch');
        console.log('runtime-payload-sharp-ok');
      };
      run().catch(error => { console.error(error); process.exit(1); });
    `
    const output = execFileSync(node, ['-e', probe], {
      timeout: 60_000, windowsHide: true, encoding: 'utf8',
      env: Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^ELECTRON_/iu.test(name))),
    })
    assert.match(output, /runtime-payload-sharp-ok/u)
    return
  }
  const sharp = requireRuntime('sharp')
  const pixel = Buffer.from([17, 103, 231])
  const png = await sharp(pixel, { raw: { width: 1, height: 1, channels: 3 } }).png().toBuffer()
  const decoded = await sharp(png).raw().toBuffer({ resolveWithObject: true })
  assert.equal(decoded.info.width, 1)
  assert.equal(decoded.info.height, 1)
  assert.equal(decoded.info.channels, 3)
  assert.deepEqual(decoded.data, pixel)
  const { saveImageFile, readImageFile } = await import(pathToFileURL(requireRuntime.resolve('@deepseek-ai/dsh-attachment-local')).href)
  const attachments = join(scratch, 'attachments', 'v1')
  const ref = await saveImageFile(attachments, { data: png, mediaType: 'image/png', name: 'pixel.png' }, {
    maxImageBytes: 4096, maxImagesPerMessage: 1, maxMessageImageBytes: 4096, maxImagePixels: 1, maxImageDimension: 1, mediaTypes: ['image/png'],
  }, { maxPixels: 1, maxDimension: 1, maxBytes: 4096 })
  const stored = await readImageFile(attachments, ref)
  assert.deepEqual(await sharp(stored.data).raw().toBuffer(), pixel)
}

/** Exercise Domino parsing through the HTML converter and GFM plugin used by web_fetch. */
function checkHtml() {
  const Turndown = requireRuntime('turndown')
  const { gfm } = requireRuntime('@joplin/turndown-plugin-gfm')
  const converter = new Turndown({ bulletListMarker: '-' })
  converter.use(gfm)
  const markdown = converter.turndown('<p>A &amp; B &copy;</p><ul><li>first</li><li>second</li></ul>'
    + '<table><thead><tr><th>Name</th><th>Value</th></tr></thead><tbody><tr><td>x</td><td>7</td></tr></tbody></table>')
  assert.match(markdown, /A & B ©/u)
  assert.match(markdown, /-\s+first\n-\s+second/u)
  assert.match(markdown, /\| Name \| Value \|/u)
  assert.match(markdown, /\| x\s+\| 7\s+\|/u)
}

try {
  const builtin = requireRuntime('node-addon-require-builtin')
  assert.equal(typeof builtin.requireBuiltin('internal/modules/esm/loader').getOrInitializeCascadedLoader, 'function')
  console.error('runtime payload: pnpm')
  await checkPnpm(resourcesRuntime)
  // FORK DIVERGENCE: the packaged session lock's prebuilt flock addon is a fork
  // surface; upstream's payload checks do not load it.
  console.error('runtime payload: flock')
  await checkFlock()
  if (process.platform === 'linux') {
    // FORK DIVERGENCE: a Linux Desktop package ships the Landlock launcher, which
    // must stay outside the archive to be spawnable.
    console.error('runtime payload: landlock')
    checkLandlockLauncher()
  }
  console.error('runtime payload: koffi')
  checkKoffi()
  console.error('runtime payload: sharp')
  await checkSharp()
  console.error('runtime payload: html')
  checkHtml()
  console.error('runtime payload: pty')
  await checkPty()
  console.error('runtime payload: search')
  await checkSearch()
  console.error('runtime payload: checks complete; awaiting process exit')
} finally {
  // This private tree contains only fixture files; Windows may release handles after terminal exit.
  await rm(scratch, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
}

// Natural event-loop drain includes node-pty's worker and console-list helper teardown.
process.once('beforeExit', () => {
  console.log(JSON.stringify({ node: process.versions.node, platform: process.platform, arch: process.arch,
    koffi: true, sharp: true, html: true, pty: true, pnpm: true, grep: true, glob: true }))
})
