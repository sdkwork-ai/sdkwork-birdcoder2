/**
 * Pack the fork-owned, git-linked plugins beside the dsh release tarballs.
 *
 * `plugins/*` are workspace members and the runtime bundles declare them as
 * dependencies, but a release family only carries `@deepseek-ai` packages, so
 * no `release:pack` call packs them. Their manifests keep `workspace:*` (or a
 * pinned version) a registry does not serve, so a release-shaped input set has
 * to carry their tarballs or the package closure and the packed-install
 * verification cannot resolve them.
 *
 * The shipped bundle dependency edges are authoritative. Their linked plugin
 * set includes the SDKWork MCP connector, usage billing, remote access and the
 * better sidebar, and follows a new mounted plugin without a second hard-coded
 * list drifting behind the bundle.
 */

import { existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { capture } from './command.ts'
import { pnpmCommand } from './process.ts'

/** One git-linked plugin that a shipped bundle mounts by package name. */
export interface MountedForkPlugin {
  readonly name: string
  /** Repository-relative directory with forward slashes. */
  readonly directory: string
}

function dependencyNames(manifestPath: string): string[] {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>
  const names: string[] = []
  for (const section of ['dependencies', 'optionalDependencies']) {
    const value = manifest[section]
    if (value === undefined) continue
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(`pack-fork-plugins: ${manifestPath} has invalid ${section}`)
    }
    names.push(...Object.keys(value))
  }
  return names
}

/**
 * Discover every populated `plugins/*` workspace member that a shipped bundle declares.
 *
 * The dependency edge, rather than a second hand-maintained plugin list, decides what
 * Desktop ships. This includes third-party plugins such as `dsh-better-sidebar` and
 * excludes a repository under `plugins/` that is an independent application and mounted
 * by no bundle, such as `sdkwork-OpenMausBot`.
 * @param root - repository root.
 * @returns Mounted plugins in directory order.
 */
export function discoverMountedForkPlugins(root: string): MountedForkPlugin[] {
  const declared = new Set<string>()
  const bundleManifests = globSync(['packages/bundle/*/package.json', 'apps/desktop-host/package.json'], { cwd: root }).sort()
  for (const manifest of bundleManifests) {
    for (const name of dependencyNames(join(root, manifest))) declared.add(name)
  }
  const plugins: MountedForkPlugin[] = []
  const names = new Set<string>()
  for (const manifest of globSync('plugins/*/package.json', { cwd: root }).sort()) {
    const path = join(root, manifest)
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { name?: unknown }
    if (typeof parsed.name !== 'string' || parsed.name === '' || !declared.has(parsed.name)) continue
    if (names.has(parsed.name)) throw new Error(`pack-fork-plugins: duplicate mounted plugin ${parsed.name}`)
    names.add(parsed.name)
    plugins.push({ name: parsed.name, directory: relative(root, dirname(path)).replaceAll('\\', '/') })
  }
  return plugins
}

/**
 * Normalize executable shebangs in a linked plugin before packing.
 *
 * A Windows checkout inherits CRLF in submodules whose own checkout does not
 * override `core.autocrlf`, and pnpm refuses a packed executable whose shebang
 * carries a carriage return. The tarball targets Unix installations too, so its
 * executable shebang must be LF.
 * @param directory - absolute plugin directory about to be packed.
 */
export function normalizePackedPluginShebangs(directory: string): void {
  const executables = new Set(globSync('bin/*', { cwd: directory }))
  const manifestPath = join(directory, 'package.json')
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { bin?: string | Record<string, string> }
    const declared = typeof manifest.bin === 'string' ? [manifest.bin] : Object.values(manifest.bin ?? {})
    for (const executable of declared) executables.add(executable)
  }
  for (const entry of executables) {
    const path = join(directory, entry)
    if (!existsSync(path)) continue
    const source = readFileSync(path, 'utf8')
    const normalized = source.replace(/\r\n/gu, '\n')
    if (normalized !== source) writeFileSync(path, normalized)
  }
}

function packDirectory(directory: string, destination: string): void {
  const [pnpm, ...args] = pnpmCommand()
  // The plugin workspace pins its own pnpm (12.4.2); a corepack-managed pnpm
  // (the container image) cannot switch versions under corepack, so the
  // version check is downgraded to a warning for this pack-only operation.
  capture(pnpm, [...args, '--pm-on-fail=ignore', '--dir', directory, 'pack', '--pack-destination', destination])
}

/**
 * Pack the fork-owned plugins into one release input set.
 * @param root - repository root.
 * @param destination - directory receiving the `.tgz` files.
 */
export function packForkPlugins(root: string, destination: string): void {
  const plugins = discoverMountedForkPlugins(root)
  if (plugins.length === 0) throw new Error('pack-fork-plugins: no shipped bundle declares a linked plugin')
  mkdirSync(destination, { recursive: true })
  for (const plugin of plugins) {
    const directory = join(root, plugin.directory)
    normalizePackedPluginShebangs(directory)
    packDirectory(directory, destination)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { out: { type: 'string' } }, allowPositionals: false })
  if (values.out === undefined) throw new Error('usage: pack-fork-plugins --out <directory>')
  packForkPlugins(resolve(import.meta.dirname, '..', '..'), resolve(values.out))
}
