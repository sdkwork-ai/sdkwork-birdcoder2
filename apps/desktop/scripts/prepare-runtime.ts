/** Prepare Desktop resources and publish their versions after every preparation stage succeeds. */

import { execFileSync } from 'node:child_process'
import { chmodSync, cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { downloadArtifact } from '@electron/get'
import extractZip from 'extract-zip'
import { readPrimaryRuntime } from '../../../packages/skill/tool-workspace-dependencies/src/index.ts'
import { isFocusPatchSupported, patchElectronDistribution } from '../packaging/electron-focus-patch/patch.ts'
import { desktopTargetPlatform, preparedElectronExecutable, resolveDesktopBuildTarget, resolveDesktopTargetBuildPaths } from './desktop-build-paths.mjs'
import { packagingStep } from './packaging-step.mjs'
import { preparePrimaryRuntime } from './prepare-primary-runtime.ts'
import { prepareDesktopCli } from './prepare-cli.ts'
import { prepareCommandLink } from './prepare-command-link.ts'
import { OPENMAUSBOT_APP_ENV, prepareOpenMausBotSidecar } from './prepare-openmausbot-sidecar.ts'
import { buildOpenMausBotPayload } from './build-openmausbot-payload.ts'

const BUILD_PATHS = resolveDesktopTargetBuildPaths()
const RUNTIME_ROOT = BUILD_PATHS.runtime

type DesktopTarget = ReturnType<typeof desktopTargetPlatform>

const ELECTRON_DOWNLOAD_ATTEMPTS = 4
const ELECTRON_DOWNLOAD_BACKOFF_MS = 20_000

/**
 * Download the target Electron distribution with bounded retries.
 *
 * FORK DIVERGENCE (upstream downloads once): `downloadArtifact` surfaces transient
 * runner network failures as a bare `TypeError: fetch failed` and aborts an otherwise
 * healthy packaging run (the linux-x64 lane of the 0.2.2-alpha.4 release failed this
 * way), so the download retries with backoff and reports the last cause before giving up.
 * @param target - platform and arch whose distribution is downloaded.
 * @returns the downloaded archive path.
 */
async function downloadElectronDistribution(target: DesktopTarget): Promise<string> {
  const require = createRequire(import.meta.url)
  const { version } = require('electron/package.json') as { version: string }
  let lastError: unknown
  for (let attempt = 1; attempt <= ELECTRON_DOWNLOAD_ATTEMPTS; attempt += 1) {
    try {
      return await downloadArtifact({
        version, platform: target.platform, arch: target.arch,
        artifactName: 'electron', cacheRoot: BUILD_PATHS.downloads,
      })
    } catch (error) {
      lastError = error
      if (attempt < ELECTRON_DOWNLOAD_ATTEMPTS) {
        console.error(`download:electron attempt ${attempt}/${ELECTRON_DOWNLOAD_ATTEMPTS} failed:`, error)
        await new Promise(resolve => setTimeout(resolve, ELECTRON_DOWNLOAD_BACKOFF_MS * attempt))
      }
    }
  }
  throw lastError
}

/** Extract the target Electron distribution and return its embedded Node version. */
async function prepareElectron({ platform, arch }: DesktopTarget): Promise<string> {
  const archive = await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'download:electron',
    () => downloadElectronDistribution({ platform, arch }))
  rmSync(BUILD_PATHS.electron, { recursive: true, force: true })
  await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'extract:electron', () => extractZip(archive, { dir: BUILD_PATHS.electron }))
  if (isFocusPatchSupported(platform, arch)) {
    await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'patch:electron-focus',
      async () => {
        patchElectronDistribution(BUILD_PATHS.electron, platform, arch)
        // The Node smoke loads the modified framework before electron-builder signs the final app.
        if (platform === 'darwin') {
          execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', join(BUILD_PATHS.electron, 'Electron.app')], { stdio: 'pipe' })
        }
      })
  }
  const executable = preparedElectronExecutable(BUILD_PATHS.electron, platform)
  // A Windows host may not run the target CPU. The workspace Electron is the same release and embeds the same Node.
  const require = createRequire(import.meta.url)
  const probe = platform === 'win32' ? require('electron') as string : executable
  return execFileSync(probe, ['-p', 'process.versions.node'], {
    encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  }).trim()
}

function prepareCli({ platform, arch }: DesktopTarget): void {
  cpSync(join(import.meta.dirname, 'node-bin'), join(RUNTIME_ROOT, 'bin'), { recursive: true })
  chmodSync(join(RUNTIME_ROOT, 'bin', 'node'), 0o755)
  const cli = join(RUNTIME_ROOT, 'cli')
  prepareDesktopCli(cli, platform)
  if (platform === 'darwin') {
    const minimumVersion = execFileSync('/usr/libexec/PlistBuddy', [
      '-c', 'Print LSMinimumSystemVersion', join(BUILD_PATHS.electron, 'Electron.app', 'Contents', 'Info.plist'),
    ], { encoding: 'utf8' }).trim()
    prepareCommandLink(cli, arch, minimumVersion)
  }
  cpSync(join(import.meta.dirname, '..', 'lib', 'command-manager-entry.js'), join(cli, 'command-manager.js'))
  cpSync(join(import.meta.dirname, 'command-path.ps1'), join(cli, 'command-path.ps1'))
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { 'defer-primary-runtime-smoke': { type: 'boolean', default: false } } })
  const target = desktopTargetPlatform(resolveDesktopBuildTarget())
  rmSync(RUNTIME_ROOT, { recursive: true, force: true })
  mkdirSync(RUNTIME_ROOT, { recursive: true })
  const preparePrimary = () => packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'prepare:primary-runtime',
    () => preparePrimaryRuntime({ deferSmoke: values['defer-primary-runtime-smoke'] }))
  let nodeVersion: string
  if (target.platform === 'win32') {
    const [electron, primary] = await Promise.allSettled([prepareElectron(target), preparePrimary()])
    if (electron.status === 'rejected') throw electron.reason
    if (primary.status === 'rejected') throw primary.reason
    nodeVersion = electron.value
  } else {
    nodeVersion = await prepareElectron(target)
    await preparePrimary()
  }
  const { pnpm } = await readPrimaryRuntime(join(RUNTIME_ROOT, 'primary-runtime'))
  if (pnpm === undefined) throw new Error('desktop runtime: primary-runtime manifest has no pnpm version')
  await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'prepare:cli', async () => { prepareCli(target) })
  // FORK DIVERGENCE (upstream ships no Bot application): the packaged OpenMausBot
  // application rides inside `resources/runtime` with the rest of the runtime payload and
  // is launched by the shell as its own process. A job that supplies a packaged
  // application directory through `DSH_DESKTOP_OPENMAUSBOT_APP` stages that; otherwise the
  // pinned application checkout is built here, because a package that stages nothing ships
  // a Bot mode that cannot start (`openmausbot: this build carries no application`).
  // `DSH_DESKTOP_OPENMAUSBOT_BUILD=0` is the explicit way to ship without Bot mode.
  await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'prepare:openmausbot', async () => {
    const supplied = (process.env[OPENMAUSBOT_APP_ENV] ?? '').trim()
    const built = supplied === '' ? buildOpenMausBotPayload(process.env) : undefined
    prepareOpenMausBotSidecar({
      ...process.env,
      [OPENMAUSBOT_APP_ENV]: supplied === '' ? built?.directory ?? '' : supplied,
    })
  })
  writeFileSync(join(RUNTIME_ROOT, 'versions.json'), `${JSON.stringify({
    schemaVersion: 1,
    node: nodeVersion,
    pnpm,
  }, undefined, 2)}\n`)
}

await main()
