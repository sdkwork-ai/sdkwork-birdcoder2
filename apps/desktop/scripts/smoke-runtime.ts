/** Boot the materialized target runtime without access to a user's Harness profile. */

import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { readPrimaryRuntime, workspaceDependencyPaths } from '../../../packages/skill/tool-workspace-dependencies/src/index.ts'
import { DesktopHostProcess } from '../src/host-process.ts'
import { createPluginProfile } from '../src/project-manager.ts'
import type { DesktopRuntimeDescriptor } from '../src/runtime-tree.ts'

const OFFICE_SKILLS = ['office']

const LINKED_PLUGIN_MODULES = new Set([
  'dsh-better-sidebar',
  'ds-harness-remote',
  '@kenz1117/dsh-ui-usage-billing',
  '@sdkwork/dsh-mcp-connector',
])

const DESKTOP_BUNDLE_NAMES = [
  '@deepseek-ai/dsh-base',
  '@deepseek-ai/dsh-web-app',
  '@deepseek-ai/dsh-desktop-host',
] as const

/** One live Loader entry returned by the packaged-runtime smoke plugin. */
export interface PackagedPluginActivation {
  readonly moduleName: string
  readonly enabled: boolean
  readonly fiberPhase: string | null
  readonly diagnostic?: string
}

/** One installed Desktop bundle row returned by the packaged-runtime smoke plugin. */
export interface PackagedBundleActivation {
  readonly name: string
  readonly error?: string
  readonly rows: readonly { readonly moduleName: string; readonly entryId?: string }[]
}

/** Live Loader and installed bundle inventory captured inside the packaged Host. */
export interface PackagedPluginInventory {
  readonly plugins: readonly PackagedPluginActivation[]
  readonly bundles: readonly PackagedBundleActivation[]
}

function isPackagedForkPlugin(moduleName: string): boolean {
  return moduleName.includes('sdkwork') || LINKED_PLUGIN_MODULES.has(moduleName)
}

/**
 * Derive the SDKWork and linked submodule plugin rows the live installed Desktop bundles promise to load.
 *
 * Rows the composition deliberately keeps switched off (such as the disabled
 * `ui-sdkwork-git-pullrequest` placeholder) appear in the bundle patch but have
 * only disabled Loader entries, so they are not promised. A module with no live
 * entry at all stays required: the smoke must report an unmounted row instead
 * of silently skipping it.
 * @param bundles - Bundle inventory read by the packaged Host, including live row ids.
 * @param plugins - Live Loader inventory returned by `pluginManager.listPlugins()`.
 * @returns Fork module names that must be enabled and active, in deterministic order.
 */
export function expectedPackagedForkPluginModules(
  bundles: readonly PackagedBundleActivation[],
  plugins: readonly PackagedPluginActivation[],
): string[] {
  const modules = new Set<string>(LINKED_PLUGIN_MODULES)
  const enabled = new Set(plugins.filter(entry => entry.enabled).map(entry => entry.moduleName))
  const disabled = new Set(plugins.filter(entry => !entry.enabled).map(entry => entry.moduleName))
  for (const name of DESKTOP_BUNDLE_NAMES) {
    const bundle = bundles.find(candidate => candidate.name === name)
    if (bundle === undefined) throw new Error(`desktop runtime: installed bundle inventory omits ${name}`)
    if (bundle.error !== undefined) throw new Error(`desktop runtime: installed bundle ${name} failed: ${bundle.error}`)
    for (const row of bundle.rows) {
      if (!isPackagedForkPlugin(row.moduleName)) continue
      if (disabled.has(row.moduleName) && !enabled.has(row.moduleName)) continue
      modules.add(row.moduleName)
    }
  }
  return [...modules].sort()
}

/**
 * Require every promised fork plugin to be enabled and active in the live Host, not merely installed.
 * @param entries - Live Loader inventory returned by `pluginManager.listPlugins()`.
 * @param expected - Enabled fork module names derived from the installed bundle patches.
 */
export function assertPackagedForkPluginsActive(
  entries: readonly PackagedPluginActivation[], expected: readonly string[],
): void {
  const inactive = expected.flatMap((moduleName) => {
    const matches = entries.filter(entry => entry.moduleName === moduleName)
    const enabled = matches.filter(entry => entry.enabled)
    if (enabled.length > 0 && enabled.every(entry => entry.fiberPhase === 'active')) return []
    return [{
      moduleName,
      states: matches.map(({ enabled, fiberPhase, diagnostic }) => ({
        enabled, fiberPhase, ...diagnostic === undefined ? {} : { diagnostic },
      })),
    }]
  })
  if (inactive.length > 0) {
    throw new Error(`desktop runtime: packaged SDKWork and linked plugins did not activate: ${JSON.stringify(inactive)}`)
  }
}

/**
 * Client budget for one Office call in the packaging smoke.
 *
 * It has to sit above the profile's per-operation LibreOffice ceiling
 * (`timeoutMs: 600000` in `packages/bundle/sdk-app/cordis.patch.yml` and its
 * web-app twin): at 240 s this side aborted a conversion the engine was still
 * allowed to finish, so the Intel macOS lane failed with a bare
 * `TimeoutError: The operation was aborted due to timeout` after the ceiling
 * had already been raised. The engine owns the failure answer; the client only
 * has to outwait it.
 */
const OFFICE_CALL_TIMEOUT_MS = 900_000

/**
 * Require the bundled `office` skill to be listed and loaded with a nonempty body.
 * @param results - Host probe results; `bytes` is the loaded body length, 0 when unlisted or not loaded.
 * @throws Error listing every result when the bundled `office` skill is missing or empty.
 */
export function assertOfficeSkillsLoadable(results: ReadonlyArray<{ readonly name: string; readonly bytes: number }>): void {
  if (!OFFICE_SKILLS.every(name => results.some(skill => skill.name === name && skill.bytes > 0))) {
    throw new Error(`desktop runtime: packaged Office skills are not loadable: ${JSON.stringify(results)}`)
  }
}

/**
 * Issue one Office smoke request without `fetch`'s 300 s response-header ceiling.
 *
 * `fetch` cannot carry these two routes: undici fails a request whose response
 * headers have not arrived within 300 s and reports it as a bare
 * `TypeError: fetch failed`, so `OFFICE_CALL_TIMEOUT_MS` never gets to decide
 * and the engine's own ceiling (`timeoutMs: 600000`) never gets to answer — the
 * Intel macOS lane failed exactly that way while the engine was still
 * converting. `node:http` has no default timeout, so this client budget is the
 * only bound and a slow runner reports what actually happened.
 * @param url - Smoke route on the Host's loopback origin.
 * @param cookie - Host authentication cookie returned with the readiness URL.
 * @param timeoutMs - Client budget for the whole request, body included.
 * @returns The response status and its complete body.
 */
function requestOfficeRoute(url: URL, cookie: string, timeoutMs: number): Promise<{ readonly status: number; readonly body: Buffer }> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(url, { headers: { cookie }, timeout: timeoutMs }, (response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => chunks.push(chunk))
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks) }))
      response.on('error', reject)
    })
    request.on('timeout', () => {
      request.destroy(new Error(`desktop runtime: ${url.pathname} exceeded the ${timeoutMs} ms client budget`))
    })
    request.on('error', reject)
    request.end()
  })
}

/**
 * Issue one Office smoke request, tolerating a single transient LibreOffice
 * engine timeout by retrying once.
 *
 * The engine's per-operation ceiling (`timeoutMs: 600000`) is a bound on a hung
 * engine, not a service-level promise, and the `macos-15-intel` release runner
 * intermittently crosses it on one of the smoke's one-page fixtures even though
 * the identical packaged engine finishes every operation in ~17 s on arm64 and
 * took 51-65 s on this lane on other days. The failure is a transient stall in
 * the runner's LibreOffice process, not a defect in the packaged runtime.
 *
 * The smoke plugin answers 504 only when the engine reports `code: 'timeout'`;
 * every other failure stays a 500 and fails immediately. A failed conversion is
 * evicted from office-kit's queue, so retrying the same route re-runs the real
 * operation rather than replaying a cached result. The retry keeps the full
 * assertion — the caller still validates the PDF/PNG/ZIP output of the
 * successful response — so this raises resilience without weakening the check.
 * @param url - Smoke route on the Host's loopback origin.
 * @param cookie - Host authentication cookie returned with the readiness URL.
 * @param timeoutMs - Client budget per attempt.
 * @returns The successful response, or the second attempt's response.
 */
async function requestOfficeRouteWithTimeoutRetry(
  url: URL, cookie: string, timeoutMs: number,
): Promise<{ readonly status: number; readonly body: Buffer }> {
  const first = await requestOfficeRoute(url, cookie, timeoutMs)
  if (first.status !== 504) return first
  console.log(`desktop runtime: ${url.pathname} hit a transient LibreOffice timeout; retrying the operation once`)
  return await requestOfficeRoute(url, cookie, timeoutMs)
}

/**
 * Check CLI package operations, Host startup, its frontend, external plugins, packaged Office skill loading,
 * and real Office rendering, conversion, and recalculation.
 * @param root - Materialized dsh resources.
 * @param node - Prepared target Electron executable.
 * @param runtime - Verified resource descriptor.
 * @param environment - Credential-scrubbed build environment and private native cache.
 * @param resourcesRuntime - Bundled interpreters outside the application archive.
 * @returns Resolves after checks and teardown; rejects on a check or teardown failure.
 */
export async function smokeDesktopRuntime(
  root: string, node: string, runtime: DesktopRuntimeDescriptor, environment: NodeJS.ProcessEnv, resourcesRuntime: string,
): Promise<void> {
  const home = mkdtempSync(join(tmpdir(), 'dsh-desktop-smoke-'))
  const profile = join(home, 'profiles', 'desktop')
  const hostEnvironment = {
    ...Object.fromEntries(Object.entries(environment).filter(([name]) => !/^(?:npm|pnpm|corepack)_/iu.test(name))),
    DSH_HOME: home, HOME: home, USERPROFILE: home,
    XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home, XDG_STATE_HOME: home,
    APPDATA: home, LOCALAPPDATA: home,
    npm_config_userconfig: join(home, 'npmrc'), npm_config_globalconfig: join(home, 'npmrc'),
    npm_config_store_dir: join(home, 'store'), npm_config_enable_global_virtual_store: 'false',
  }
  const host = new DesktopHostProcess(node, root, profile, {
    environment: hostEnvironment, primaryRuntime: join(resourcesRuntime, 'primary-runtime'),
    packageManager: { pnpm: join(resourcesRuntime, 'primary-runtime', 'dependencies', 'pnpm', 'bin', 'pnpm.mjs'), nodeBin: join(resourcesRuntime, 'bin') },
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    writeFileSync(join(home, 'npmrc'), '')
    createPluginProfile(profile)
    const pluginName = 'desktop-runtime-smoke-plugin'
    const plugin = join(home, pluginName)
    mkdirSync(plugin, { recursive: true })
    const installedName = 'desktop-installed-smoke-plugin'
    const installedPlugin = join(home, installedName)
    mkdirSync(installedPlugin)
    writeFileSync(join(installedPlugin, 'package.json'), JSON.stringify({
      name: installedName, version: '1.0.0', type: 'module', exports: './index.js', dsh: { bundle: { patch: './bundle.yml' } },
    }))
    writeFileSync(join(installedPlugin, 'index.js'), `
export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/desktop-smoke-installed',
    handler(_request, response) { response.end('installed plugin ready') } }))
}
`)
    writeFileSync(join(installedPlugin, 'bundle.yml'), `- insert:\n    - id: ${installedName}\n      name: ${installedName}\n      inject: [webServer]\n`)
    appendFileSync(join(profile, 'pnpm-workspace.yaml'), 'offline: true\nupdateNotifier: false\n')
    const cli = join(root, 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js')
    const runCli = (args: string[]) => promisify(execFile)(node,
      ['--expose-internals', cli, 'plugin', '--profile', 'desktop', ...args],
      { cwd: home, env: { ...hostEnvironment, ELECTRON_RUN_AS_NODE: '1' }, timeout: 120_000, windowsHide: true })
    await runCli(['add', `file:${installedPlugin}`, '--offline', '--ignore-scripts'])
    const installedEntry = join(profile, 'node_modules', installedName, 'index.js')
    if (readFileSync(installedEntry, 'utf8') !== readFileSync(join(installedPlugin, 'index.js'), 'utf8')) {
      throw new Error('desktop runtime: CLI did not install the local plugin')
    }
    await runCli(['remove', installedName])
    if (existsSync(installedEntry)) throw new Error('desktop runtime: CLI did not remove the local plugin')
    console.log('desktop runtime: CLI offline plugin installation and removal passed')
    const primary = join(resourcesRuntime, 'primary-runtime')
    const dependencies = workspaceDependencyPaths(primary, await readPrimaryRuntime(primary))
    await promisify(execFile)(dependencies.python, ['-I', '-B',
      fileURLToPath(new URL('../tests/fixtures/office-conversion-inputs.py', import.meta.url)), home],
    { env: environment, timeout: 120_000, windowsHide: true })
    const inputs = ['docx', 'xlsx', 'pptx'].map(extension => ({ extension,
      bytes: readFileSync(join(home, `input.${extension}`)).toString('base64') }))
    const cordis = runtime.sharedPackages.find(entry => entry.name === '@deepseek-ai/cordis')
    if (cordis === undefined) throw new Error('desktop runtime: missing shared Cordis package')
    writeFileSync(join(plugin, 'package.json'), JSON.stringify({
      name: pluginName, version: '1.0.0', type: 'module', exports: './index.js',
      peerDependencies: { '@deepseek-ai/cordis': cordis.version }, dsh: { bundle: { patch: './bundle.yml' } },
    }))
    writeFileSync(join(plugin, 'index.js'), `
import { Context } from '@deepseek-ai/cordis'
import { inspect } from 'node:util'
import { readFile } from 'node:fs/promises'
function respondOfficeError(response, error) {
  // Only the engine's own timeout is retryable (504). Every other failure is a
  // real smoke failure and must fail the lane on the first attempt (500).
  response.statusCode = error != null && error.code === 'timeout' ? 504 : 500
  response.end(inspect(error, { depth: 5 }))
}
export function apply(ctx) {
  if (!(ctx instanceof Context)) throw new Error('desktop runtime: external plugin loaded another Cordis instance')
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/desktop-smoke',
    handler(_request, response) { response.end('plugin route ready') } }))
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/desktop-smoke-plugins',
    async handler(_request, response) {
      try {
        const [entries, bundles] = await Promise.all([
          ctx.pluginManager.listPlugins(),
          ctx.pluginManager.listBundles({ names: ${JSON.stringify(DESKTOP_BUNDLE_NAMES)} }),
        ])
        response.end(JSON.stringify({
          plugins: entries.map(({ moduleName, enabled, fiberPhase, diagnostic }) => ({
            moduleName, enabled, fiberPhase, ...diagnostic === undefined ? {} : { diagnostic },
          })),
          bundles: bundles.map(({ name, error, rows }) => ({
            name, ...error === undefined ? {} : { error: error.code },
            rows: rows.map(({ moduleName, entryId }) => ({
              moduleName, ...entryId === undefined ? {} : { entryId },
            })),
          })),
        }))
      } catch (error) {
        response.statusCode = 500
        response.end(inspect(error, { depth: 5 }))
      }
    } }))
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/desktop-smoke-install',
    async handler(_request, response) {
      try {
        response.end(JSON.stringify(await ctx.pluginManager.installBundle(${JSON.stringify(installedPlugin)})))
      } catch (error) {
        response.statusCode = 500
        response.end(inspect(error, { depth: 5 }))
      }
    } }))
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/desktop-smoke-skills',
    async handler(_request, response) {
      try {
        const names = ${JSON.stringify(OFFICE_SKILLS)}
        const listed = new Set((await ctx.skills.list()).map(skill => skill.name))
        const loaded = await Promise.all(names.map(async name => {
          const skill = listed.has(name) ? await ctx.skills.get(name) : undefined
          return { name, bytes: skill?.content.length ?? 0 }
        }))
        response.end(JSON.stringify(loaded))
      } catch (error) {
        response.statusCode = 500
        response.end(inspect(error, { depth: 5 }))
      }
    } }))
  for (const input of ${JSON.stringify(inputs)}) {
    ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/desktop-smoke-office/' + input.extension,
      async handler(_request, response) {
        try {
          const bytes = Buffer.from(input.bytes, 'base64')
          const result = await ctx.officeKit.convert({ extension: input.extension, priority: 'foreground',
            source: { key: 'desktop-smoke-' + input.extension, version: 'fixture', bytes: bytes.length,
              async read() { return { bytes, version: 'fixture' } } } })
          response.end(Buffer.from(result.pdf))
        } catch (error) {
          respondOfficeError(response, error)
        }
      } }))
    ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/desktop-smoke-office-operations/' + input.extension,
      async handler(_request, response) {
        try {
          const bytes = Buffer.from(input.bytes, 'base64')
          const source = (operation) => ({ key: 'desktop-smoke-' + operation + '-' + input.extension, version: 'fixture', bytes: bytes.length,
            async read() { return { bytes, version: 'fixture' } } })
          // This asserts the pipeline, not its throughput: two pages at 4 MP
          // prove exactly what four at 16 MP proved (the PNG signature), and the
          // lighter raster keeps the slowest release machine inside the 180 s
          // office-kit ceiling. The Intel macOS runner exceeded it twice while
          // the arm64 runner finished every Office operation in 17 s, and the
          // packaged engine is identical on both, so the budget was measuring
          // the runner rather than the product.
          const rendered = await ctx.officeKit.renderImages({ extension: input.extension, source: source('images'),
            maxImages: 2, maxPixels: 4194304, maxDimension: 4096, maxBytes: 64 * 1024 * 1024 })
          const format = { docx: 'odt', xlsx: 'ods', pptx: 'odp' }[input.extension]
          const converted = await ctx.officeKit.convertTo({ extension: input.extension, format,
            source: source('convert'), output: { owner: 'desktop-smoke', name: 'converted.' + format } })
          const recalculated = input.extension === 'xlsx'
            ? await ctx.officeKit.recalculate({ extension: 'xlsx', format: 'xlsx', source: source('recalculate'),
              output: { owner: 'desktop-smoke', name: 'recalculated.xlsx' } })
            : undefined
          response.end(JSON.stringify({
            images: rendered.images.map(image => Buffer.from(image.png.subarray(0, 8)).toString('hex')),
            converted: (await readFile(converted.path)).subarray(0, 4).toString('hex'),
            recalculated: recalculated === undefined ? null : (await readFile(recalculated.path)).subarray(0, 4).toString('hex'),
          }))
        } catch (error) {
          respondOfficeError(response, error)
        }
      } }))
  }
}
`)
    writeFileSync(join(plugin, 'bundle.yml'), '- insert:\n    - id: desktop-runtime-smoke-plugin\n      name: desktop-runtime-smoke-plugin\n      inject: [webServer, officeKit, pluginManager, skills]\n')
    cpSync(plugin, join(profile, 'node_modules', pluginName), { recursive: true })
    const manifest = JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    manifest.dependencies = { ...manifest.dependencies, [pluginName]: `file:${plugin}` }
    manifest.dsh.profile.bundles.push(pluginName)
    writeFileSync(join(profile, 'package.json'), JSON.stringify(manifest))
    writeFileSync(join(profile, 'cordis.patch.yml'), '- id: webserver\n  config:\n    host: 127.0.0.1\n    port: 0\n')
    const ready = await Promise.race([host.start(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => { reject(new Error('desktop runtime: Host readiness exceeded 120 seconds')) }, 120_000)
    })])
    clearTimeout(timer)
    const cookie = ready.authenticationCookie
    const response = await fetch(new URL('/', ready.url), { headers: { cookie } })
    if (response.status !== 200 || !(await response.text()).includes('<html')) {
      throw new Error('desktop runtime: packaged frontend smoke failed')
    }
    const pluginResponse = await fetch(new URL('/desktop-smoke', ready.url), { headers: { cookie } })
    if (await pluginResponse.text() !== 'plugin route ready') throw new Error('desktop runtime: plugin HTTP route failed')
    const plugins = await fetch(new URL('/desktop-smoke-plugins', ready.url), {
      headers: { cookie }, signal: AbortSignal.timeout(120_000),
    })
    if (!plugins.ok) throw new Error(`desktop runtime: plugin inventory failed: ${await plugins.text()}`)
    const inventory = await plugins.json() as PackagedPluginInventory
    const expectedPlugins = expectedPackagedForkPluginModules(inventory.bundles, inventory.plugins)
    assertPackagedForkPluginsActive(inventory.plugins, expectedPlugins)
    console.log(`desktop runtime: ${expectedPlugins.length} SDKWork and linked plugins active`)
    const installation = await fetch(new URL('/desktop-smoke-install', ready.url), {
      headers: { cookie }, signal: AbortSignal.timeout(120_000),
    })
    const installationResult = await installation.text()
    const installed = await fetch(new URL('/desktop-smoke-installed', ready.url), { headers: { cookie } })
    if (!installation.ok || !installed.ok || await installed.text() !== 'installed plugin ready') {
      throw new Error(`desktop runtime: bundled pnpm plugin installation failed: ${installationResult}`)
    }
    const skills = await fetch(new URL('/desktop-smoke-skills', ready.url), { headers: { cookie }, signal: AbortSignal.timeout(120_000) })
    if (!skills.ok) throw new Error(`desktop runtime: Office skill loading failed: ${await skills.text()}`)
    const loadedSkills = await skills.json() as { name: string; bytes: number }[]
    assertOfficeSkillsLoadable(loadedSkills)
    console.log('desktop runtime: packaged Office skills listed and loaded')
    for (const { extension } of inputs) {
      const converted = await requestOfficeRouteWithTimeoutRetry(new URL(`/desktop-smoke-office/${extension}`, ready.url), cookie, OFFICE_CALL_TIMEOUT_MS)
      if (converted.status !== 200) throw new Error(`desktop runtime: ${extension} conversion failed: ${converted.body.toString()}`)
      const pdf = converted.body
      if (!/^%PDF-\d\.\d/u.test(pdf.subarray(0, 8).toString())
        || !pdf.subarray(-1024).toString().trimEnd().endsWith('%%EOF')) {
        throw new Error(`desktop runtime: invalid ${extension} PDF output`)
      }
    }
    for (const { extension } of inputs) {
      const operations = await requestOfficeRouteWithTimeoutRetry(new URL(`/desktop-smoke-office-operations/${extension}`, ready.url), cookie, OFFICE_CALL_TIMEOUT_MS)
      if (operations.status !== 200) throw new Error(`desktop runtime: ${extension} Office operations failed: ${operations.body.toString()}`)
      const result = JSON.parse(operations.body.toString('utf8')) as { images: string[]; converted: string; recalculated: string | null }
      // PNG images, then ZIP containers for OpenDocument and XLSX outputs.
      if (result.images.length === 0 || result.images.some(signature => signature !== '89504e470d0a1a0a')
        || result.converted !== '504b0304' || (extension === 'xlsx' ? result.recalculated !== '504b0304' : result.recalculated !== null)) {
        throw new Error(`desktop runtime: invalid ${extension} Office operation output: ${JSON.stringify(result)}`)
      }
    }
    console.log('desktop runtime: DOCX, XLSX, PPTX to PDF, image rendering, conversion, and recalculation passed')
  } finally {
    clearTimeout(timer)
    try { await host.stop() } finally {
      await rm(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
    }
  }
}
