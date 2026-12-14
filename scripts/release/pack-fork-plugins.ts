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
 * The plugins packed here are the ones this deployment mounts:
 * `dsh-ui-usage-billing` (the settings-menu usage card),
 * `sdkwork-mcp-connector` (the in-tree fork of `dsh-mcp-connector`, whose own
 * `@sdkwork/mcp-app-sdk` dependency is a registry package that must be
 * published at the version the packed manifest names before the bundle is
 * released), and `ds-harness-remote` (a git-linked plugin whose pinned version
 * the registry does not serve — the packed-install verification would otherwise
 * fail with ETARGET, exactly like `@xmanrui/dsh-im` before it).
 */

import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { capture } from './command.ts'
import { pnpmCommand } from './process.ts'

/**
 * Plugin packages whose pinned versions no registry serves.
 *
 * `sdkwork-mcp-connector` is the in-tree fork of `dsh-mcp-connector`: the Web
 * bundle declares it as a `workspace:*` dependency, so its tarball has to exist
 * in the release input set for the packed manifest to resolve.
 */
const FORK_PLUGINS = ['plugins/dsh-ui-usage-billing', 'plugins/sdkwork-mcp-connector', 'plugins/ds-harness-remote'] as const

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
  for (const pluginDirectory of FORK_PLUGINS) {
    const directory = join(root, pluginDirectory)
    if (!existsSync(join(directory, 'package.json'))) {
      throw new Error(`pack-fork-plugins: ${pluginDirectory} is not populated; run \`git submodule update --init\``)
    }
  }
  mkdirSync(destination, { recursive: true })
  for (const pluginDirectory of FORK_PLUGINS) packDirectory(join(root, pluginDirectory), destination)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { out: { type: 'string' } }, allowPositionals: false })
  if (values.out === undefined) throw new Error('usage: pack-fork-plugins --out <directory>')
  packForkPlugins(resolve(import.meta.dirname, '..', '..'), resolve(values.out))
}
