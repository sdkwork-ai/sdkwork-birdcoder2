/**
 * Build the in-tree SDKWork MCP connector's shipped halves.
 *
 * `plugins/sdkwork-mcp-connector` vendors the connector product's build output
 * as its source (`src/`), because the plugin is composed by this repository
 * rather than installed from a registry. Two kinds of artifacts come out of it:
 *
 * - every module is copied into `lib/` unchanged, so the vendored layout keeps
 *   the relative paths its own halves and its `ui/` pages rely on, and
 * - `src/sdkwork-catalog.js` is bundled with its `@sdkwork/*` imports inlined,
 *   because those SDKWork sibling packages are source-only workspace members
 *   that a packaged runtime never installs. A bare import left in the shipped
 *   artifact fails at load in the installed application, and the Desktop package
 *   closure refuses to ship the workspace-only dependency at all.
 *
 * Freshness is content-addressed, mirroring `scripts/build-better-sidebar.mjs`.
 * The stamp hashes the vendored sources and build inputs **and** the resolved
 * SDKWork packages, so bumping `@sdkwork/mcp-app-sdk` (or anything else in its
 * closure) rebuilds the inlined catalog module instead of shipping a stale
 * client. `postinstall` and the `build:artifacts` gate both run this script, so
 * a fresh checkout, a CI job, and a local packaging run build the same bytes.
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PLUGIN = join(ROOT, 'plugins', 'sdkwork-mcp-connector')
const SOURCE = join(PLUGIN, 'src')
const OUTPUT = join(PLUGIN, 'lib')

/** Modules the bundle step owns; every other source module is copied verbatim. */
const BUNDLED = ['sdkwork-catalog.js']

/** Artifacts one successful build must have produced. */
const ARTIFACTS = [
  join(OUTPUT, 'index.js'),
  join(OUTPUT, 'client.js'),
  join(OUTPUT, 'web.js'),
  join(OUTPUT, 'sdkwork-catalog.js'),
]

/** Directories whose contents decide whether the artifacts are stale. */
const SOURCE_DIRECTORIES = [SOURCE]

/** Build inputs outside the source tree. */
const SOURCE_FILES = [
  join(PLUGIN, 'package.json'),
  join(PLUGIN, 'tsdown.config.ts'),
  join(PLUGIN, 'cordis.patch.yml'),
]

/**
 * SDKWork packages the bundled module reaches, in resolution order. Each entry
 * searches the plugin first, then the package resolved before it, because the
 * sibling closure links its own members inside its own `node_modules`.
 */
const SDK_PACKAGES = [
  ['@sdkwork/mcp-app-sdk', []],
  ['@sdkwork/sdk-common', ['@sdkwork/mcp-app-sdk']],
  ['@sdkwork/utils', ['@sdkwork/mcp-app-sdk', '@sdkwork/sdk-common']],
]

/** Other packages the copied modules import from a registry, never bundled. */
const RUNTIME_DEPENDENCIES = ['@deepseek-ai/schemastery', '@deepseek-ai/dsh-storage-domain']

/** Build-stamp location, shared by every repository build. */
const STAMP = join(ROOT, '.dsh-build', 'sdkwork-mcp-connector-build.json')
const STAMP_FORMAT = 1

/** Marker a self-contained catalog module must not carry. */
const BARE_SDK_IMPORT = /from\s+['"]@sdkwork\//

/**
 * Read one file's SHA-256.
 * @param path - absolute file path.
 * @returns lowercase hex digest.
 */
function fileDigest(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

/**
 * Repository-relative POSIX path, which keeps the digest platform-independent.
 * @param path - absolute file path.
 * @returns path relative to the repository root with `/` separators.
 */
function relativePath(path) {
  return relative(ROOT, path).split(sep).join('/')
}

/**
 * Every file below one directory, in stable path order.
 * @param path - directory to walk.
 * @returns absolute file paths.
 */
function directoryFiles(path) {
  const files = []
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const child = join(path, entry.name)
    if (entry.isDirectory()) files.push(...directoryFiles(child))
    else if (entry.isFile()) files.push(child)
  }
  return files.sort()
}

/**
 * Walk up from a resolved module to the directory whose manifest names it.
 * These packages do not export `./package.json`, so the manifest is located
 * from the entry rather than resolved as a subpath.
 * @param entry - absolute path of the resolved module entry.
 * @param name - expected package name.
 * @returns the package directory, or undefined when no ancestor manifest matches.
 */
function packageDirectoryOf(entry, name) {
  let directory = dirname(entry)
  for (let depth = 0; depth < 8; depth += 1) {
    const manifestPath = join(directory, 'package.json')
    if (existsSync(manifestPath)) {
      try {
        if (JSON.parse(readFileSync(manifestPath, 'utf8')).name === name) return directory
      } catch {
        return undefined
      }
    }
    const parent = dirname(directory)
    if (parent === directory) return undefined
    directory = parent
  }
  return undefined
}

/**
 * Resolve one package's real directory from a list of importer directories.
 *
 * Module resolution comes first because that is what the bundler follows: a
 * registry copy the sibling itself installed is the code that ends up inlined.
 * The workspace member directory is the fallback — a checkout whose install
 * predates the sibling clone (or pruned its links) still has the member on
 * disk, and pnpm would have linked exactly that directory.
 * @param name - package name.
 * @param searchDirectories - directories whose `node_modules` are tried in order.
 * @returns the resolved directory, or undefined when it does not resolve.
 */
function resolvedPackageDirectory(name, searchDirectories = [PLUGIN]) {
  for (const directory of searchDirectories) {
    try {
      const require = createRequire(join(directory, 'package.json'))
      const resolved = packageDirectoryOf(require.resolve(name), name)
      if (resolved !== undefined) return resolved
    } catch {
      // Try the next importer.
    }
  }
  return workspaceMemberDirectory(name)
}

/** Lazily built `name -> directory` map of every workspace member on disk. */
let workspaceMembers

/**
 * Directories the workspace patterns match, one level of `*` per segment.
 * @param base - directory the remaining segments are resolved against.
 * @param segments - pattern segments still to match.
 * @returns matching directories.
 */
function patternDirectories(base, segments) {
  if (segments.length === 0) return [base]
  const [head, ...rest] = segments
  if (head === '*') {
    if (!existsSync(base)) return []
    return readdirSync(base, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .flatMap(entry => patternDirectories(join(base, entry.name), rest))
  }
  const next = join(base, head)
  return existsSync(next) ? patternDirectories(next, rest) : []
}

/**
 * Map every workspace member name to its directory.
 *
 * The siblings live outside the repository, so a member is only present when
 * its checkout is; patterns that match nothing contribute no entries.
 * @returns package name to absolute directory.
 */
function workspaceMemberDirectories() {
  if (workspaceMembers !== undefined) return workspaceMembers
  workspaceMembers = new Map()
  const workspacePath = join(ROOT, 'pnpm-workspace.yaml')
  if (!existsSync(workspacePath)) return workspaceMembers
  const workspace = yaml.load(readFileSync(workspacePath, 'utf8'))
  const patterns = Array.isArray(workspace?.packages) ? workspace.packages : []
  for (const pattern of patterns) {
    if (typeof pattern !== 'string' || pattern.startsWith('!')) continue
    for (const directory of patternDirectories(ROOT, pattern.split('/').filter(Boolean))) {
      const manifestPath = join(directory, 'package.json')
      if (!existsSync(manifestPath)) continue
      try {
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
        if (typeof manifest.name === 'string' && !workspaceMembers.has(manifest.name)) {
          workspaceMembers.set(manifest.name, directory)
        }
      } catch {
        // A member with an unreadable manifest is not a resolution candidate.
      }
    }
  }
  return workspaceMembers
}

/**
 * Resolve a package to its workspace member directory.
 * @param name - package name.
 * @returns the member directory, or undefined when the workspace has no such member.
 */
function workspaceMemberDirectory(name) {
  return workspaceMemberDirectories().get(name)
}

/**
 * Resolve every SDKWork package the bundled module reaches, each one through
 * the packages resolved before it.
 * @returns resolved directories plus the packages that did not resolve.
 */
function resolveSdkClosure() {
  const closure = new Map()
  const missing = []
  for (const [name, predecessors] of SDK_PACKAGES) {
    const directories = [PLUGIN, ...predecessors.map(packageName => closure.get(packageName)).filter(Boolean)]
    const directory = resolvedPackageDirectory(name, directories)
    if (directory === undefined) {
      missing.push({ name, directories })
      continue
    }
    closure.set(name, directory)
  }
  return { closure: missing.length === 0 ? closure : undefined, missing }
}

/**
 * Digest the resolved SDKWork closure: package manifests and their published
 * bytes. The plugin ships an inlined client, so a sibling update must rebuild.
 * @param closure - resolved package directories.
 * @returns a stable digest.
 */
function sdkClosureDigest(closure) {
  const digest = createHash('sha256')
  for (const [name, directory] of closure) {
    const files = directoryFiles(directory).filter(path => !path.includes(`${sep}node_modules${sep}`)
      && !path.endsWith('.map'))
    digest.update(`${name}\0${relativePath(directory)}\0`)
    for (const path of files) {
      digest.update(`${relative(directory, path).split(sep).join('/')}\0${fileDigest(path)}\n`)
    }
  }
  return digest.digest('hex')
}

/**
 * Digest the runtime dependencies whose published version the plugin declares.
 * @returns sorted name@version pairs, so a manifest bump is visible.
 */
function runtimeDependencyVersions() {
  const versions = []
  for (const name of RUNTIME_DEPENDENCIES) {
    const directory = resolvedPackageDirectory(name)
    if (directory === undefined) continue
    const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'))
    versions.push(`${name}@${String(manifest.version)}`)
  }
  return versions.sort()
}

/**
 * Hash every build input into one digest.
 * @returns the digest, or the SDKWork packages that did not resolve.
 */
function inputDigest() {
  const { closure, missing } = resolveSdkClosure()
  if (closure === undefined) return { missing }
  const files = [
    ...SOURCE_DIRECTORIES.filter(path => existsSync(path)).flatMap(directoryFiles),
    ...SOURCE_FILES.filter(path => existsSync(path)),
  ].sort()
  const digest = createHash('sha256')
  for (const path of files) digest.update(`${relativePath(path)}\0${fileDigest(path)}\n`)
  digest.update(`sdk\0${sdkClosureDigest(closure)}\n`)
  digest.update(`runtime\0${runtimeDependencyVersions().join('\n')}\n`)
  return { digest: digest.digest('hex'), missing: [] }
}

/**
 * Hash the artifacts one successful build must have produced.
 * @returns a path-to-digest record, or undefined when one artifact is missing.
 */
function artifactDigests() {
  const digests = {}
  for (const path of ARTIFACTS) {
    if (!existsSync(path) || !statSync(path).isFile()) return undefined
    digests[relativePath(path)] = fileDigest(path)
  }
  return digests
}

/**
 * Read the last successful build stamp.
 * @returns the parsed stamp, or undefined when it is absent or unreadable.
 */
function readStamp() {
  if (!existsSync(STAMP)) return undefined
  try {
    const value = JSON.parse(readFileSync(STAMP, 'utf8'))
    if (
      value?.formatVersion !== STAMP_FORMAT
      || typeof value.inputsSha256 !== 'string'
      || typeof value.artifacts !== 'object'
      || value.artifacts === null
      || Array.isArray(value.artifacts)
    ) return undefined
    return value
  } catch {
    return undefined
  }
}

/**
 * Report whether the artifact set still matches one stamp and its inputs.
 * @param stamp - a parsed build stamp.
 * @param inputs - digest of the current build inputs.
 * @returns true only when the inputs and every artifact are unchanged.
 */
function isCurrent(stamp, inputs) {
  if (stamp === undefined || stamp.inputsSha256 !== inputs) return false
  const artifacts = artifactDigests()
  if (artifacts === undefined) return false
  const expected = Object.keys(stamp.artifacts).sort()
  const actual = Object.keys(artifacts).sort()
  if (expected.length !== actual.length || expected.some((path, index) => path !== actual[index])) return false
  return expected.every(path => stamp.artifacts[path] === artifacts[path])
}

/**
 * Record the inputs that produced the current artifacts.
 * @param inputs - digest returned by {@link inputDigest}.
 * @param artifacts - digests returned by {@link artifactDigests}.
 */
function writeStamp(inputs, artifacts) {
  mkdirSync(dirname(STAMP), { recursive: true })
  writeFileSync(STAMP, `${JSON.stringify({
    formatVersion: STAMP_FORMAT,
    inputsSha256: inputs,
    artifacts,
  }, undefined, 2)}\n`)
}

/**
 * Copy every vendored module into `lib/`, leaving the bundled entries to tsdown.
 * @param source - source directory.
 * @param target - artifact directory.
 */
function copyModules(source, target) {
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, entry.name)
    const to = join(target, entry.name)
    if (entry.isDirectory()) {
      mkdirSync(to, { recursive: true })
      copyModules(from, to)
      continue
    }
    if (!entry.isFile()) continue
    if (source === SOURCE && BUNDLED.includes(entry.name)) continue
    mkdirSync(target, { recursive: true })
    copyFileSync(from, to)
  }
}

/**
 * Environment that points the bundle at the App SDK's committed `./generated`
 * source. The subpath's own `exports` names a `dist` the sibling gitignores, so
 * a clean checkout would leave the bare import in the artifact.
 * @returns the environment override, or an empty object when the source is absent.
 */
function generatedSdkEnvironment() {
  const { closure } = resolveSdkClosure()
  const sdkDirectory = closure?.get('@sdkwork/mcp-app-sdk')
  if (sdkDirectory === undefined) return {}
  const source = join(sdkDirectory, 'generated', 'server-openapi', 'src', 'index.ts')
  return existsSync(source) ? { DSH_SDKWORK_MCP_SDK_GENERATED_SOURCE: source } : {}
}

if (!existsSync(join(PLUGIN, 'package.json'))) {
  throw new Error('build-sdkwork-mcp-connector: plugins/sdkwork-mcp-connector is missing its package.json')
}

const inputs = inputDigest()
if (inputs.digest === undefined) {
  // The SDKWork closure is a workspace sibling. A lane that installs only this
  // repository's own closure never materializes it, and such a lane never ships
  // the plugin either, so `--optional` (postinstall) skips instead of failing.
  const optional = process.argv.includes('--optional')
  const message = 'the @sdkwork closure does not resolve from this checkout; '
    + 'run `pnpm install` with the sibling workspaces present'
  const detail = inputs.missing
    .map(({ name, directories }) => `${name} (searched ${directories.map(relativePath).join(', ')})`)
    .join('; ')
  if (optional) {
    console.log(`build-sdkwork-mcp-connector: skipped — ${message} [${detail}]`)
    process.exit(0)
  }
  throw new Error(`build-sdkwork-mcp-connector: ${message} [${detail}]`)
}

if (isCurrent(readStamp(), inputs.digest)) {
  console.log('build-sdkwork-mcp-connector: artifacts are current')
} else {
  const runner = join(ROOT, 'node_modules', 'tsdown', 'dist', 'run.mjs')
  if (!existsSync(runner)) {
    const optional = process.argv.includes('--optional')
    if (optional) {
      console.log('build-sdkwork-mcp-connector: skipped — tsdown is missing; run `pnpm install`')
      process.exit(0)
    }
    throw new Error('build-sdkwork-mcp-connector: tsdown is missing; run `pnpm install`')
  }
  console.log('build-sdkwork-mcp-connector: building the MCP connector plugin')
  rmSync(OUTPUT, { recursive: true, force: true })
  mkdirSync(OUTPUT, { recursive: true })
  copyModules(SOURCE, OUTPUT)
  execFileSync(process.execPath, [runner, '--config', 'tsdown.config.ts'], {
    cwd: PLUGIN,
    stdio: 'inherit',
    env: { ...process.env, ...generatedSdkEnvironment() },
  })
  const catalog = join(OUTPUT, 'sdkwork-catalog.js')
  if (!existsSync(catalog)) throw new Error('build-sdkwork-mcp-connector: the build produced no sdkwork-catalog.js')
  if (BARE_SDK_IMPORT.test(readFileSync(catalog, 'utf8'))) {
    throw new Error('build-sdkwork-mcp-connector: sdkwork-catalog.js still imports @sdkwork/*; '
      + 'the packaged runtime installs no workspace-only SDK')
  }
  const artifacts = artifactDigests()
  if (artifacts === undefined) throw new Error('build-sdkwork-mcp-connector: the build did not produce every expected artifact')
  writeStamp(inputs.digest, artifacts)
}
