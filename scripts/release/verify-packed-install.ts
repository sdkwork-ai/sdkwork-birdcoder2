/**
 * Install packed tarballs into a throwaway consumer outside the repository and
 * drive the installed executable with plain Node. Its npm cache belongs to that
 * consumer and is removed with it on normal completion or failure.
 *
 * Every tarball the installed tree needs comes from `--from`, so the only
 * registry traffic is for external dependencies. That matters beyond hermetic
 * verification: the harness packages declare the vendored framework as a peer,
 * those packages live in another release sequence, and this job must not depend
 * on the registry already carrying versions that match — one pull request may
 * bump both families before either releases — so a dsh verification passes the
 * vendored family's pack output too.
 *
 * What this proves is that `files` selected a complete payload and that the
 * declared dependency ranges resolve. A workspace link or a stale `lib/` in the
 * checkout cannot stand in for a missing file here.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { selectPacks } from './platform-packs.ts'
import { releaseFamily } from './families.ts'
import { capture } from './command.ts'
import { isEntry } from './process.ts'
import { verifyInstalledProductIsolation } from './installed-product-isolation.ts'

/**
 * Environment for the installed artifact: no host Node hooks, no host DeepSeek
 * Harness home, and no ambient npm user agent that would confuse npm.
 * @param consumerRoot - the throwaway consumer directory.
 * @returns The child environment.
 */
function consumerEnvironment(consumerRoot: string): NodeJS.ProcessEnv {
  const environment = { ...process.env }
  delete environment.pnpm_config_user_agent
  delete environment.NPM_CONFIG_USER_AGENT
  delete environment.NODE_OPTIONS
  delete environment.NODE_PATH
  environment.DSH_HOME = resolve(consumerRoot, '.dsh')
  environment.DSH_AGENTS_HOME = resolve(consumerRoot, '.agents')
  environment.DSH_TELEMETRY_DISABLED = '1'
  return environment
}

/**
 * Packed tarballs and their compatibility with the verification host, as `file:` dependency entries.
 *
 * The directories are read by their contents rather than a pack order file: a
 * directory here can hold tarballs packed only to satisfy a cross-sequence
 * dependency, which no release order describes.
 * @param directories - absolute directories holding packed tarballs.
 * @returns Package name to tarball URL, version, and host compatibility.
 */
function packedDependencies(directories: readonly string[]): Map<string, { url: string; version: string; compatible: boolean }> {
  const dependencies = new Map<string, { url: string; version: string; compatible: boolean }>()
  for (const candidate of selectPacks(directories)) {
    dependencies.set(candidate.name, {
      url: pathToFileURL(candidate.path).href,
      version: candidate.version,
      compatible: candidate.compatible,
    })
  }
  return dependencies
}

/** Install platform-compatible tarballs under `--from` and drive the `--family` entry. */
function main(): void {
  const { values } = parseArgs({
    options: { family: { type: 'string' }, from: { type: 'string', multiple: true } },
    allowPositionals: false,
  })
  if (values.family === undefined || values.from === undefined || values.from.length === 0) {
    throw new Error('usage: verify-packed-install.ts --family <dsh|vendor> --from <packed directory> [--from ...]')
  }

  const family = releaseFamily(values.family)
  const entry = family.installedEntry
  if (entry === undefined) {
    console.log(`release verify-packed-install: family ${family.id} publishes no executable, nothing to drive`)
    return
  }

  const root = process.cwd()
  const packed = packedDependencies(values.from.map(directory => resolve(root, directory)))
  const expected = packed.get(entry.packageName)
  if (expected === undefined) throw new Error(`${entry.packageName} is not among the packed tarballs`)

  const consumerRoot = mkdtempSync(join(tmpdir(), `dsh-packed-${family.id}-`))
  try {
    // Every `@deepseek-ai/*` edge — regular or peer — must resolve to the packed
    // tarballs. The vendored community plugins declare dsh peer ranges
    // (`>=0.2.0-rc.1 <0.3.0-0`) whose semver prerelease tuples can never match a
    // prerelease release version like `0.2.2-rc.4`, so npm's peer resolution
    // cannot dedupe against the packed root instances and instead installs
    // registry copies of old `@deepseek-ai/*` releases — versions that still
    // ship the experimental bundles this verification refuses. The overrides
    // pin the whole namespace to the same specs the root declares (npm requires
    // an override for a direct dependency to repeat its exact spec), so peer
    // auto-install keeps working for third-party peers like `@types/react`
    // while the registry serves no `@deepseek-ai/*` package at all.
    const overrides = Object.fromEntries([...packed]
      .filter(([name]) => name.startsWith('@deepseek-ai/'))
      .map(([name, entryPacked]) => [name, entryPacked.url]))
    writeFileSync(join(consumerRoot, 'package.json'), `${JSON.stringify({
      name: `dsh-packed-install-${family.id}`,
      version: '0.0.0',
      private: true,
      dependencies: Object.fromEntries([...packed].filter(([, entryPacked]) => entryPacked.compatible)
        .map(([name, entryPacked]) => [name, entryPacked.url])),
      // Keep foreign-platform metadata local without turning those tarballs into required installations.
      optionalDependencies: Object.fromEntries([...packed].filter(([, entryPacked]) => !entryPacked.compatible)
        .map(([name, entryPacked]) => [name, entryPacked.url])),
      overrides,
    }, null, 2)}\n`)

    const environment = consumerEnvironment(consumerRoot)
    console.log(`release verify-packed-install: installing ${String(packed.size)} tarball(s) into ${consumerRoot}`)
    // Optional dependencies stay in the install: omitting them also skips
    // esbuild's per-platform binary packages, whose self-install fallback then
    // resolves a mismatched binary. The Landlock platform packages are optional
    // deps of their entry, so a missing platform tarball is a skipped warning
    // rather than a failure — which is what optional means here. Their entry
    // package is a plain dependency of dsh-sandbox-local, so its tarball is
    // supplied through --from.
    capture('npm', ['install', '--cache', join(consumerRoot, '.npm-cache'), '--no-audit', '--no-fund', '--package-lock=false'],
      { cwd: consumerRoot, env: environment })

    const installedEntry = join(consumerRoot, 'node_modules', entry.packageName)
    const packageCount = verifyInstalledProductIsolation(installedEntry)
    console.log(`release verify-packed-install: ${String(packageCount)} default-product packages exclude experimental packages`)
    const bin = join(consumerRoot, 'node_modules', ...entry.packageName.split('/'), entry.binPath)
    const version = capture(process.execPath, [bin, '--version'], { cwd: consumerRoot, env: environment })
    if (version !== expected.version) {
      throw new Error(`installed ${entry.packageName} --version reported ${JSON.stringify(version)}, expected ${expected.version}`)
    }
    console.log(`release verify-packed-install: installed ${entry.packageName} reports ${version}`)
  } finally {
    rmSync(consumerRoot, { recursive: true, force: true })
  }
}

if (isEntry(import.meta.url)) main()
