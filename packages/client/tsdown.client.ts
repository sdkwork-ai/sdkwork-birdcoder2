/**
 * Shared tsdown preset for UI plugin client bundles. Emits a closure-factory
 * artifact: the bundle calls window.__ModuleLoader__.load({id, factory, meta})
 * and resolves externals through the injected require (loader module table —
 * cordis DI entities, no globals, no import map). Dynamic imports inline into
 * the single artifact (`inlineDynamicImports`): a code-split chunk's relative
 * require has no module-table answer. CSS is compiled by
 * lightningcss inside the bundle: `x.module.css` yields its hashed class map
 * while each output chunk exposes deferred stylesheet text through its metadata
 * factory. `x.css?inline` exports compiled text without registering a resource. The virtual
 * loaders register each real stylesheet as a watch dependency. Images and fonts under
 * `src/client/assets/`, imported from Client code or referenced by relative
 * `url()` in the package's own stylesheets, are emitted under `lib/assets/`
 * with their content revision in the file name and become document-relative
 * URLs served by the client-modules asset route. The files that an imported
 * dependency stylesheet references are emitted under
 * `lib/assets/vendor/<dependency>/`, keeping only the first `url()` source of
 * each `@font-face`. Such a package exports `./assets/*` as `./lib/assets/*`,
 * and its Node Client face rejects asset imports.
 * Non-experimental client outputs reject experimental module and stylesheet
 * inputs, including origins recorded by chained source maps.
 * A source `import()` of a package module becomes `require.async` on a split
 * `client.<name>.js` chunk. Chunks may require each other synchronously: each
 * registration lists those chunks as `deps`, each `require.async` names the
 * target's remaining chunk group in a `{ deps }` prefetch hint, and the chunks
 * the entry requires move into `client.js` ahead of the entry's registration,
 * without source mappings for their lines; a dynamic import of one of those
 * chunks stays a synchronous `require` because no file is left to download.
 * The `provides` option of an `immediately` package bundles each listed module
 * id as one more chunk that `client.js` carries, and names the ids in the
 * `provides` field of the entry registration.
 */
import { randomBytes } from 'node:crypto'
import { readFile, readdir, rm, rmdir, stat, utimes } from 'node:fs/promises'
import { existsSync, globSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { createRequire, isBuiltin } from 'node:module'
import { basename, dirname, isAbsolute, join, posix, relative, resolve as resolvePath, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Rolldown, type TsdownPlugin, type UserConfig } from 'tsdown'
import { compile as tailwindCompile, optimize as tailwindOptimize } from '@tailwindcss/node'
import { Scanner as TailwindScanner, type SourceEntry as TailwindSourceEntry } from '@tailwindcss/oxide'
import { transform, type CSSModuleExports, type CustomAtRules, type Url, type Visitor } from 'lightningcss'
import {
  PACKAGE_ASSET_EXPORT,
  PACKAGE_ASSET_EXPORT_TARGET,
  PACKAGE_ASSET_FILES_ENTRY,
  PACKAGE_ASSET_MEDIA_TYPES,
  packageAssetMediaType,
  packageAssetReference,
  packageAssetRevision,
  packageAssetRevisionedPath,
} from './modules/src/assets.ts'
import { CLIENT_CHUNK_FILE } from './modules/src/chunks.ts'
import { optionalStringArray, stripClientSuffix } from './modules/src/protocol.ts'
import { PLATFORM_MODULES, PRELOADED_CLIENT_EXTERNALS, STATIC_MODULE_MANIFEST_EXPORT } from './web/src/platform.ts'
import { clientBuildEnvironmentDefines, clientBuildValueDefines } from '../../scripts/client-build-environment.ts'
import { readBuildFace, type TsdownBuildFaceMeta } from '../../scripts/tsdown-build-face.ts'
import { isExperimentalPackageName } from '../../scripts/experimental-package-policy.ts'
import { BundleInputIsolation, physicalBundleInput } from '../../scripts/bundle-input-isolation.ts'

/**
 * Virtual-id wrapper keeping module CSS away from tsdown's own css pipeline
 * (which requires @tsdown/css). The suffix matters: tsdown's guard matches ids
 * ending in `.css`, so the virtual id must not.
 */
const CSS_VIRTUAL_PREFIX = '\0dsh-css:'
const GLOBAL_CSS_VIRTUAL_PREFIX = '\0dsh-global-css:'
const INLINE_CSS_VIRTUAL_PREFIX = '\0dsh-inline-css:'
const CSS_VIRTUAL_SUFFIX = '.mjs'
const INLINE_CSS_QUERY = '?inline'

/** Compiled stylesheet expression retained until its resource's text function runs. */
interface CompiledClientStyle {
  /** Stylesheet path within the importing package, the key of its metadata record. */
  readonly path: string
  readonly expression: string
}

/**
 * Name a compiled stylesheet by its path within the importing package: the package's own files by their
 * `src`-relative path, and a dependency's file as `node_modules/<package>/<path>`.
 * @param id - Importing package, used in diagnostics.
 * @param packageDir - Importing package directory.
 * @param fileId - Physical stylesheet path.
 * @param expression - Compiled stylesheet text expression.
 * @returns The stylesheet's metadata key and expression.
 */
function compiledClientStyle(
  id: string,
  packageDir: string,
  fileId: string,
  expression: string,
): CompiledClientStyle {
  // Rolldown canonicalizes module ids through symbolic links; the package directory arrives as the caller wrote it.
  const file = realpathSync(fileId)
  const local = pathBelow(realpathSync(packageDir), file)
  if (local !== undefined) return { path: local.split(sep).join('/').replace(/^lib\/types\//, 'src/'), expression }
  let directory = dirname(file)
  while (dirname(directory) !== directory) {
    const manifestPath = join(directory, 'package.json')
    if (existsSync(manifestPath)) {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { name?: string }
      if (typeof manifest.name === 'string') {
        return { path: `node_modules/${manifest.name}/${relative(directory, file).split(sep).join('/')}`, expression }
      }
    }
    directory = dirname(directory)
  }
  throw new Error(`tsdown: ${id}: stylesheet ${fileId} has no package owner`)
}

/**
 * Contract layers and pure folds a client bundle may inline: browser-safe
 * values with no runtime identity to share (no Symbol/instanceof/singleton state).
 * Everything else under @deepseek-ai/* is either a module-table entry
 * (external) or a leak the purity gate rejects.
 *
 * Cascade containment for the sheets host packages inline from external
 * SDKWork applications: the layer statement, the optional late family layer,
 * and the per-surface scope. Kept in its own pure module so the stylesheet
 * contract can be tested — and exercised in a real browser — without loading
 * the bundler.
 */
export {
  EMBEDDED_APP_CSS_LAYER,
  EMBEDDED_APP_LAYER_ORDER,
  EMBEDDED_APPSTORE_CSS_LAYER,
  embedAppStylesheetInLayer,
  scopeStyleSheetUtilities,
  type EmbeddedAppStyleOptions,
} from './embedded-app-styles.ts'
export const INLINE_SAFE = /^(?:@deepseek-ai\/dsh-(?:file-reference|fs-patch|host-apiproxy|session|llm|tools|brand|error|official-bundles|deque|output-retention|typert-protocol|util-code-language|util-crypto|util-text-search|util-text-secrets|util-time|util-values|util-workspace-path)(?:\/|$)|@deepseek-ai\/dsh-client-sdkwork-office(?:\/|$)|@deepseek-ai\/dsh-util-file-drag$|@deepseek-ai\/dsh-token-meter\/client$|@deepseek-ai\/dsh-commands\/builtin$|@deepseek-ai\/dsh-native-command\/types$|@deepseek-ai\/dsh-host-open-in-app\/shared$|@deepseek-ai\/dsh-sdkwork-skillhub\/shared$|@deepseek-ai\/dsh-plugin-manager\/(?:catalog|grammar|registry|source)$|@deepseek-ai\/dsh-session-reference\/grammar$|@deepseek-ai\/dsh-plugin-market-index\/source$|@deepseek-ai\/dsh-api-session-controller\/client\/directories$|@deepseek-ai\/dsh-agent-preset-registry\/display$|@deepseek-ai\/dsh-api-workspace-controller\/default-workspace$|@deepseek-ai\/dsh-spill-policy\/notice$)/

/**
 * Vendored framework libraries: rescoped into @deepseek-ai, so the gate below
 * would read them as plugin packages. They carry no cross-plugin runtime
 * identity to share — the framework itself is a requested module-table row
 * (external), while these are ordinary libraries a browser bundle inlines.
 */
const VENDORED_LIBRARY = /^@deepseek-ai\/(?:(?:cosmokit|schemastery)(?:\/|$)|cordis-plugin-timer$)/

/** Generated descriptor/codec contribution with no shared runtime identity. */
const GENERATED_REMOTE = /^@deepseek-ai\/dsh-[a-z0-9]+(?:-[a-z0-9]+)*\/remote$/

/**
 * Workspace mode replaces an empty config array with the root defaults. A
 * falsey entry instead removes this package before entry resolution.
 */
const SKIP_WORKSPACE_BUILD: UserConfig = { entry: '' }

/**
 * Loader-table plugin external: ui-sdkwork-iam provides the authenticated-mode page
 * shell and gate used by every SDKWork-backed mode page (drive, appstore,
 * knowledge, video, image, assets). The module loader's `stripClientSuffix`
 * resolves `require("@deepseek-ai/dsh-client-ui-sdkwork-iam/client")` to the
 * `@deepseek-ai/dsh-client-ui-sdkwork-iam` factory — no platform seed row needed.
 * ui-sdkwork-iam is an immediately-tier row: its factory is registered before any
 * dependent consumer bundle materializes.
 */
const IAM_CLIENT_EXEMPTION = '@deepseek-ai/dsh-client-ui-sdkwork-iam/client'

/**
 * Externals resolved from the loader module table: the platform seed entries
 * plus documented loader-table exemptions for cross-plugin shared modules.
 */
export const CLIENT_EXTERNALS: readonly string[] = [
  ...PLATFORM_MODULES, IAM_CLIENT_EXEMPTION,
]

const REPOSITORY_ROOT = fileURLToPath(new URL('../..', import.meta.url))

/** File suffixes tried when resolving a sibling package specifier to source, in preference order. */
const SDKWORK_SOURCE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'] as const

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/**
 * Resolve a sibling module request to the physical source file that implements
 * it. Sibling `exports` maps can route a subpath at a `dist/*` build output
 * that a fresh clone (every release runner) does not carry, so a request that
 * lands on a missing `dist/` file falls back to the mirrored `src/` file.
 * TypeScript sources are preferred over any emitted `.js` sibling left in a
 * developer checkout so the compiled bundle is identical locally and in CI.
 * @param base - absolute path candidate, extension optional or a package export target.
 * @returns an existing source file, or undefined when none exists.
 */
function resolveSdkworkSourceFile(base: string): string | undefined {
  const candidates: string[] = []
  const sourceStem = base.replace(/\.(?:[cm]?js|jsx)$/u, '')
  if (sourceStem !== base) {
    candidates.push(
      `${sourceStem}.ts`, `${sourceStem}.tsx`, `${sourceStem}.mts`, `${sourceStem}.cts`,
      base, `${sourceStem}.jsx`, `${sourceStem}.mjs`, `${sourceStem}.cjs`,
    )
  } else {
    candidates.push(base)
    for (const extension of SDKWORK_SOURCE_EXTENSIONS) candidates.push(`${base}${extension}`)
  }
  for (const extension of SDKWORK_SOURCE_EXTENSIONS) candidates.push(join(base, `index${extension}`))
  for (const candidate of candidates) {
    if (isFile(candidate)) return candidate
  }
  return undefined
}

/** Map a missing `dist/` export target onto the package's `src/` tree. */
function resolveSdkworkDistToSource(packageDir: string, target: string): string | undefined {
  const normalized = target.split(sep).join('/')
  if (!normalized.includes('/dist/')) return undefined
  const repositoryRelative = normalized.replace(/^.*\/dist\//u, 'src/')
  return resolveSdkworkSourceFile(join(packageDir, repositoryRelative))
}

interface SdkworkPackageManifest {
  readonly exports?: unknown
  readonly module?: unknown
  readonly main?: unknown
}

function readSdkworkPackageManifest(packageDir: string): SdkworkPackageManifest | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'))
    return typeof parsed === 'object' && parsed !== null ? parsed as SdkworkPackageManifest : undefined
  } catch {
    return undefined
  }
}

const SDKWORK_EXPORT_CONDITIONS = ['import', 'browser', 'default', 'module', 'require'] as const

function sdkworkExportTarget(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) {
    for (const entry of value) {
      const resolved = sdkworkExportTarget(entry)
      if (resolved !== undefined) return resolved
    }
    return undefined
  }
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  for (const condition of SDKWORK_EXPORT_CONDITIONS) {
    if (!(condition in record)) continue
    const resolved = sdkworkExportTarget(record[condition])
    if (resolved !== undefined) return resolved
  }
  for (const [condition, nested] of Object.entries(record)) {
    if (condition === 'types') continue
    const resolved = sdkworkExportTarget(nested)
    if (resolved !== undefined) return resolved
  }
  return undefined
}

/** Resolve one sibling package specifier (root or subpath) through its manifest and source tree. */
function resolveSdkworkPackageModule(packageDir: string, subpath: string | undefined): string | undefined {
  const manifest = readSdkworkPackageManifest(packageDir)
  const exportsField = manifest?.exports
  const exportKey = subpath === undefined || subpath === '' ? '.' : `./${subpath}`
  let relative: string | undefined
  if (typeof exportsField === 'string') {
    if (exportKey === '.') relative = exportsField
  } else if (typeof exportsField === 'object' && exportsField !== null && !Array.isArray(exportsField)) {
    const fields = exportsField as Record<string, unknown>
    const hasSubpathKeys = Object.keys(fields).some(key => key.startsWith('.'))
    if (hasSubpathKeys) {
      if (exportKey in fields) {
        relative = sdkworkExportTarget(fields[exportKey])
      } else {
        for (const [pattern, target] of Object.entries(fields)) {
          const star = pattern.indexOf('*')
          if (star < 0) continue
          const prefix = pattern.slice(0, star)
          const suffix = pattern.slice(star + 1)
          if (!exportKey.startsWith(prefix) || !exportKey.endsWith(suffix)) continue
          const matched = exportKey.slice(prefix.length, exportKey.length - suffix.length)
          const resolved = sdkworkExportTarget(target)
          if (resolved !== undefined) relative = resolved.replace('*', matched)
          if (relative !== undefined) break
        }
      }
    } else if (exportKey === '.') {
      relative = sdkworkExportTarget(fields)
    }
  }
  if (relative === undefined) {
    if (subpath === undefined || subpath === '') {
      if (typeof manifest?.module === 'string') relative = manifest.module
      else if (typeof manifest?.main === 'string') relative = manifest.main
    } else {
      relative = `./${subpath}`
    }
  }
  if (relative === undefined) return undefined
  const target = resolvePath(packageDir, relative)
  return resolveSdkworkSourceFile(target) ?? resolveSdkworkDistToSource(packageDir, target)
}

interface SdkworkSourceIndex {
  readonly aliases: Record<string, string>
  readonly packageDirs: ReadonlyMap<string, string>
  readonly wildcardPatterns: ReadonlyArray<{ readonly prefix: string; readonly target: string }>
  readonly workspaceMembers: ReadonlyMap<string, string>
}

/** Unscoped `sdkwork-*` workspace members, the names whose package links pull a sibling checkout. */
function sdkworkWorkspaceMembers(): Map<string, string> {
  const members = new Map<string, string>()
  let workspace: string
  try {
    workspace = readFileSync(join(REPOSITORY_ROOT, 'pnpm-workspace.yaml'), 'utf8')
  } catch {
    return members
  }
  for (const match of workspace.matchAll(/^\s*-\s*["'](\.\.\/[^"']+)["']\s*$/gmu)) {
    const row = match[1]
    if (row === undefined) continue
    const family = row.endsWith('/*')
    const dir = resolvePath(REPOSITORY_ROOT, family ? row.slice(0, -2) : row)
    let candidates: string[]
    if (family) {
      try {
        candidates = readdirSync(dir, { withFileTypes: true })
          .filter(entry => entry.isDirectory())
          .map(entry => join(dir, entry.name))
      } catch {
        continue
      }
    } else {
      candidates = [dir]
    }
    for (const candidate of candidates) {
      const manifest = readSdkworkPackageManifest(candidate)
      const name = (manifest as { name?: unknown } | undefined)?.name
      if (typeof name === 'string' && /^sdkwork-[a-z0-9-]+$/u.test(name) && !members.has(name)) {
        members.set(name, candidate)
      }
    }
  }
  return members
}

function nearestPackageDir(file: string): string | undefined {
  let dir = dirname(file)
  while (true) {
    if (existsSync(join(dir, 'package.json'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
}

/**
 * Source resolution for SDKWork sibling packages: package roots alias to their
 * pinned source entries (from `tsconfig.base.json` paths, the single source of
 * truth), and subpath / unscoped requests resolve through the sibling package's
 * manifest and source tree. The release runner clones the pinned siblings
 * without `node_modules` or `dist`, so resolution must not depend on sibling
 * installs or build residue: a request that fell through would surface as a
 * runtime external the loader module table cannot answer.
 * @returns Exact root aliases plus the index the sibling resolver plugin reads.
 */
function sdkworkSourceIndex(): SdkworkSourceIndex {
  // tsconfig.base.json is JSONC (// comments); strip line comments before parsing.
  const source = readFileSync(join(REPOSITORY_ROOT, 'tsconfig.base.json'), 'utf8')
    .split('\n').map(line => line.replace(/\/\/.*$/, '')).join('\n')
  const baseConfig = JSON.parse(source) as {
    compilerOptions?: { paths?: Record<string, readonly string[]> }
  }
  const aliases: Record<string, string> = {}
  const packageDirs = new Map<string, string>()
  const wildcardPatterns: { prefix: string; target: string }[] = []
  for (const [specifier, targets] of Object.entries(baseConfig.compilerOptions?.paths ?? {})) {
    if (!specifier.startsWith('@sdkwork/')) continue
    if (specifier.endsWith('/*')) {
      const target = targets.find(candidate => candidate.includes('*'))
      if (target !== undefined) {
        wildcardPatterns.push({
          prefix: specifier.slice(0, -1),
          target: resolvePath(REPOSITORY_ROOT, target),
        })
      }
      continue
    }
    // A specifier may list a local pinned copy before its ../sdkwork-* sibling
    // fallback; pick the first path that actually exists so a fresh CI clone
    // resolves the relative sibling while a local checkout can pin around
    // sibling drift without editing any other checkout.
    const target = targets.find(candidate => existsSync(resolvePath(REPOSITORY_ROOT, candidate)))
    if (target === undefined) continue
    const resolved = resolvePath(REPOSITORY_ROOT, target)
    aliases[specifier] = resolved
    if (/^@sdkwork\/[^/]+$/u.test(specifier) && !packageDirs.has(specifier)) {
      const packageDir = nearestPackageDir(resolved)
      if (packageDir !== undefined) packageDirs.set(specifier, packageDir)
    }
  }
  // ui-sdkwork-token-plan imports three ui-pc-react subpaths whose package
  // exports point at dist builds the release runner does not carry; their
  // source files sit at src/<subpath>, so map them explicitly. Keep this list
  // in sync with the subpaths the packaged bundles actually import (the
  // sdkwork import-coverage gate reports any drift).
  const UI_PC_REACT_SRC = resolvePath(REPOSITORY_ROOT, '../sdkwork-ui/sdkwork-ui-pc-react/src')
  aliases['@sdkwork/ui-pc-react/theme'] = join(UI_PC_REACT_SRC, 'theme')
  aliases['@sdkwork/ui-pc-react/components/ui/actions'] = join(UI_PC_REACT_SRC, 'components/ui/actions')
  aliases['@sdkwork/ui-pc-react/components/ui/feedback'] = join(UI_PC_REACT_SRC, 'components/ui/feedback')
  return { aliases, packageDirs, wildcardPatterns, workspaceMembers: sdkworkWorkspaceMembers() }
}

const SDKWORK_SOURCE_INDEX = sdkworkSourceIndex()
const SDKWORK_SOURCE_ALIASES = SDKWORK_SOURCE_INDEX.aliases

function isSdkworkSourceSpecifier(specifier: string): boolean {
  return specifier.startsWith('@sdkwork/') || /^sdkwork-[a-z0-9-]+(?:\/|$)/u.test(specifier)
}

function resolveSdkworkSpecifier(index: SdkworkSourceIndex, specifier: string): string | undefined {
  const exact = index.aliases[specifier]
  if (exact !== undefined) return resolveSdkworkSourceFile(exact) ?? exact
  if (specifier.startsWith('@sdkwork/')) {
    for (const wildcard of index.wildcardPatterns) {
      if (!specifier.startsWith(wildcard.prefix)) continue
      const resolved = resolveSdkworkSourceFile(wildcard.target.replace('*', specifier.slice(wildcard.prefix.length)))
      if (resolved !== undefined) return resolved
    }
    const root = specifier.split('/').slice(0, 2).join('/')
    const packageDir = index.packageDirs.get(root)
    if (packageDir !== undefined) {
      const resolved = resolveSdkworkPackageModule(packageDir, specifier.slice(root.length + 1))
      if (resolved !== undefined) return resolved
    }
    return undefined
  }
  const unscoped = /^(sdkwork-[a-z0-9-]+)(?:\/(.+))?$/u.exec(specifier)
  if (unscoped === null) return undefined
  const name = unscoped[1]
  if (name === undefined) return undefined
  const packageDir = index.workspaceMembers.get(name)
  return packageDir === undefined ? undefined : resolveSdkworkPackageModule(packageDir, unscoped[2])
}

/**
 * Resolve sibling-package imports (roots, subpaths, unscoped members) to the
 * pinned checkout's source before rolldown's node_modules walk can land on a
 * sibling's own install or a `dist/` export a fresh clone lacks.
 */
function sdkworkSiblingResolver(id: string): TsdownPlugin {
  return {
    name: 'dsh-sdkwork-sibling-resolver',
    resolveId: {
      order: 'pre',
      handler(source: string, importer: string | undefined) {
        if (importer === undefined || importer.endsWith('.css')) return null
        if (!isSdkworkSourceSpecifier(source)) return null
        const resolved = resolveSdkworkSpecifier(SDKWORK_SOURCE_INDEX, source)
        if (resolved !== undefined) return resolved
        throw new Error(
          `tsdown: ${id}: cannot resolve sibling import ${JSON.stringify(source)} from ${importer} — `
          + 'map its package in tsconfig.base.json paths or join it in pnpm-workspace.yaml so the bundle inlines it',
        )
      },
    },
  }
}

/** Optional-dependency probes a browser bundle may leave external; each is wrapped in try/catch by its owner. */
const OPTIONAL_EXTERNAL_REQUIRES: ReadonlySet<string> = new Set(['@emotion/is-prop-valid'])

function sdkworkResolveModules(packageDir: string): string[] {
  const directories = [
    'node_modules',
    join(resolvePath(packageDir), 'node_modules'),
    join(REPOSITORY_ROOT, 'node_modules'),
    join(REPOSITORY_ROOT, 'node_modules/.pnpm/node_modules'),
  ]
  const invocationStore = join(process.cwd(), 'node_modules/.pnpm/node_modules')
  if (!directories.includes(invocationStore)) directories.push(invocationStore)
  return directories
}

/**
 * Fail the build when an emitted browser chunk keeps a runtime `require` the
 * loader module table cannot answer. Such a require throws when the plugin
 * factory materializes in the browser, while the build itself stays green.
 */
function clientExternalGate(id: string, isRequested: (specifier: string) => boolean): TsdownPlugin {
  return {
    name: 'dsh-client-bundle-external-gate',
    generateBundle(_options, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') continue
        // Restrict the literal to module-specifier characters so a template
        // literal in bundled source that spells `require("` + name + `")` does
        // not read as a runtime require.
        for (const match of output.code.matchAll(/\brequire\(\s*(["'])([A-Za-z0-9@_./:~-]+)\1\s*\)/gu)) {
          const specifier = match[2]
          if (specifier === undefined || specifier.startsWith('.') || specifier.startsWith('/')) continue
          if (isRequested(specifier) || isBuiltin(specifier) || OPTIONAL_EXTERNAL_REQUIRES.has(specifier)) continue
          throw new Error(
            `client bundle external gate: ${id}: ${output.fileName} leaves ${JSON.stringify(specifier)} as a runtime require — `
            + 'the loader module table cannot answer it; resolve the package to source so tsdown inlines it',
          )
        }
      }
    },
  }
}

/** The baseline module-table requests of a static library's manifest factory. */
const PLATFORM_REQUESTS: ReadonlySet<string> = new Set(PLATFORM_MODULES)

/** Rebase a physical lib-relative source onto a browser URL that mirrors the repository directories. */
function browserSourcePath(source: string, sourcemapPath: string): string {
  if (!source.startsWith('.')) return source
  const physicalSource = resolvePath(dirname(sourcemapPath), source)
  const repositoryPath = relative(REPOSITORY_ROOT, physicalSource).split(sep).join('/')
  return repositoryPath.startsWith('packages/') ? `../../../${repositoryPath}` : source
}

/**
 * Resolve Tailwind's JavaScript and stylesheet modules from the declaring
 * package's own install rather than the stylesheet's directory. The Tailwind
 * compile plugins run with stylesheets inside sibling SDKWork checkouts,
 * which carry no node_modules on the release runner; every declaring package
 * lists the Tailwind runtime and plugins it compiles as devDependencies, so
 * its require reaches the workspace store. Bare ids the package does not
 * install fall through to default resolution from the stylesheet directory.
 * @param configUrl - `import.meta.url` of the declaring tsdown config.
 * @returns `css` and `js` resolvers for `@tailwindcss/node` compile options.
 */
/**
 * A Tailwind v4 source sheet opens with its bare import or any Tailwind
 * directive. Plain sheets keep the verbatim inline path; sheets with
 * `@source`/`@variant`/`@custom-variant`/`@theme`/`@plugin` must go through
 * the compiler so their relative `@import` chain is inlined and the
 * compile-time directives are dropped — otherwise a `<style>` tag ships
 * `@import "./x.css"` verbatim and the renderer 404s the stylesheet.
 */
const TAILWIND_SOURCE_SHEET = /^@import\s+["']tailwindcss["']|^@(?:plugin|source|variant|custom-variant|theme)\s+/m

/**
 * Compile one Tailwind v4 source sheet through the same pipeline the app
 * shell's Vite build uses: compile with package-install resolvers, scan the
 * sheet's own package sources for candidates, optimize. Plain sheets keep the
 * verbatim inline path.
 * @param cssPath - absolute stylesheet path.
 * @param addWatchFile - watch-registration callback from the loader hook.
 * @returns the compiled, minified CSS text.
 */
async function compileTailwindSourceSheet(cssPath: string, addWatchFile: (id: string) => void): Promise<string> {
  const resolvers = tailwindResolvers(cssPath)
  const dependencies = new Set<string>([cssPath])
  const source = await readFile(cssPath, 'utf8')
  const compiler = await tailwindCompile(source, {
    base: dirname(cssPath),
    customCssResolver: resolvers.css,
    customJsResolver: resolvers.js,
    onDependency: dependency => { dependencies.add(dependency) },
  })
  const packageRoot = packageJsonRootOf(cssPath)
  const sources: TailwindSourceEntry[] = [
    ...compiler.sources,
    ...(packageRoot === undefined ? [] : [{ base: join(packageRoot, 'src'), pattern: '**/*', negated: false }]),
  ]
  const scanner = new TailwindScanner({ sources })
  const candidates = scanner.scan()
  const compiled = tailwindOptimize(compiler.build(candidates), { minify: true }).code
  for (const file of scanner.files) dependencies.add(file)
  for (const glob of scanner.globs) dependencies.add(glob.base)
  for (const entry of sources) dependencies.add(entry.base)
  for (const dependency of dependencies) addWatchFile(dependency)
  return compiled
}

/** Nearest package.json directory above a file, or undefined. */
function packageJsonRootOf(file: string): string | undefined {
  let dir = dirname(file)
  while (dir.length > 3) {
    if (existsSync(join(dir, 'package.json'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
  return undefined
}

export function tailwindResolvers(configUrl: string): {
  css: (id: string, base: string) => Promise<string | undefined>
  js: (id: string, base: string) => Promise<string | undefined>
} {
  const require = createRequire(configUrl)
  const resolve = async (id: string, css: boolean): Promise<string | undefined> => {
    if (id.startsWith('.') || id.startsWith('/')) return undefined
    try {
      // The stylesheet side loads the bare package through its `style` field.
      return require.resolve(css && id === 'tailwindcss' ? 'tailwindcss/index.css' : id)
    } catch {
      return undefined
    }
  }
  return {
    css: (id) => resolve(id, true),
    js: (id) => resolve(id, false),
  }
}

/**
 * Build the tsdown config for one UI plugin package: the node-half lib build
 * plus the browser client bundle. Client packages emit both halves during the
 * Client pass by default; packages needed for Host reflection may opt into the
 * earlier Host pass. A package-level tsdown.config.ts REPLACES the root
 * workspace layout, so the lib half must be restated here — dropping it leaves
 * the package without lib/index.js and the host Loader cannot import its node
 * half. The Client build consumes `lib/types` and chains those tsc maps, with
 * original source content, into the standalone plugin map.
 * @param packageDirOrId - the package's own directory, normally the config's
 * `import.meta.dirname`, or the package name the fork's own preset call sites
 * spell out. Its `package.json` name is the plugin id stamped into the
 * __ModuleLoader__.load handoff and onto the injected style tags, and the
 * owner segment of its asset URLs; its `src/client/assets/` holds the only
 * own images and fonts the browser bundle may reference, beside the files its
 * imported dependency stylesheets reference.
 * @param libEntry - node-half entries.
 * @param options - phase placement, lib overrides, optional independently bundled Node Client, companion configs,
 * per-file Client banner, and the module ids the browser bundle provides.
 * @returns ENV-selected tsdown config for the current build face. Evaluating it throws when `options.provides` is set
 * for a package that does not declare `dsh.client.immediately: true`, names the package itself, or gives two ids one
 * chunk file name.
 * @throws {Error} when `<packageDir>/package.json` is unreadable or declares no name.
 */
export function clientBundle(
  packageDirOrId: string,
  libEntry: readonly string[],
  options: ClientBundleOptions = {},
): BuildFaceConfig {
  const packageDir = presetPackageDir(packageDirOrId)
  const manifest = readPackageManifest(packageDir)
  const lib = clientLibraryConfig(manifest, libEntry, options.lib, packageDir)
  return (inlineConfig, meta) => {
    const face = readBuildFace(inlineConfig, meta)
    const clientEntry = face === undefined ? 'src/client/index.ts' : 'lib/types/client/index.js'
    const client = clientConfig(manifest, packageDir, clientEntry, face === undefined, options.clientBanner, options.dualClient === true, options.provides)
    const node = [lib, ...(options.companions ?? [])]
    const clientFaces = options.dualClient === true
      ? [nodeClientConfig(manifest, clientEntry, packageDir), client]
      : [client]
    if (face === 'host') return options.hostPhase === true ? node : [SKIP_WORKSPACE_BUILD]
    if (face === 'client') {
      return options.hostPhase === true ? clientFaces : [...node, ...clientFaces]
    }
    return [...node, ...clientFaces]
  }
}

/**
 * Build one statically delivered Client module as an ESM manifest in `lib/index.js`.
 * Shared workspace dependencies resolve through the module loader; third-party
 * imports remain ESM dependencies of the final shell build.
 *
 * Calling this preset is what puts a package in the static assembly channel,
 * so the call sites are the roster: gates read it through
 * {@link isStaticLinkedConfig} rather than a second hand-kept list. A package on
 * this roster must not be a module-table row as well — the browser would take
 * the statically linked copy and a provider's bytes would sit unused in its
 * bundle.
 * @param packageDirOrId - the package's own directory, normally the config's
 * `import.meta.dirname`, or the package name the fork's own preset call sites
 * spell out; its `package.json` name is used in tsdown diagnostics.
 * @param libEntry - Single emitted index entry consumed from `lib/types`.
 * @returns ENV-selected config for the Client build face.
 * @throws {Error} when the package manifest or index entry is invalid.
 */
export function staticLinked(packageDirOrId: string, libEntry: readonly string[]): BuildFaceConfig {
  const manifest = presetManifest(packageDirOrId)
  const entry = libEntry[0]
  if (libEntry.length !== 1 || entry === undefined || basename(entry, '.js') !== 'index') {
    throw new Error(`tsdown: ${manifest.name} staticLinked requires one index entry`)
  }
  return clientOnly([staticManifestConfig(manifest.name, presetPackageDir(packageDirOrId), entry)])
}

/**
 * Build native ESM bootstrap entries whose CSS loads before the module renderer.
 * Bare imports remain available for the final shell bundle to resolve.
 * @param packageDir - Package directory containing the shell's package.json.
 * @param libEntry - Emitted JavaScript entries, each with a distinct output basename.
 * @returns ENV-selected configs for the Client build face.
 */
export function clientShell(packageDir: string, libEntry: readonly string[]): BuildFaceConfig {
  const { name } = readPackageManifest(packageDir)
  const names = new Set(libEntry.map(entry => basename(entry, '.js')))
  if (names.size !== libEntry.length) {
    throw new Error(`tsdown: ${name} entries collide on an output name: ${libEntry.join(', ')}`)
  }
  return clientOnly(libEntry.map(entry => staticManifestConfig(name, packageDir, entry)))
}

/**
 * Whether a package's tsdown configs put it in the static assembly channel.
 * The roster has no separate list: gates load each package's own
 * `tsdown.config.ts`, call it for the Client face, and ask this.
 * @param configs - configs a package's build-face function returned.
 * @returns true when at least one config belongs to static module or shell assembly.
 */
export function isStaticLinkedConfig(configs: readonly UserConfig[]): boolean {
  return configs.some(config => (config.plugins as readonly { name?: string }[] | undefined ?? [])
    .some(plugin => plugin.name === STATIC_LINKED_PLUGIN))
}

/**
 * Build a Client-only Node library during the Client pass.
 * @param packageDirOrId - the package's own directory, normally the config's
 * `import.meta.dirname`, or the package name the fork's own preset call sites
 * spell out; its `package.json` name is used in tsdown diagnostics.
 * @param libEntry - Emitted JavaScript entries consumed from `lib/types`.
 * @returns ENV-selected tsdown config for the Client build face.
 * @throws {Error} when the package manifest is unreadable or declares no name.
 */
export function clientLibrary(packageDirOrId: string, libEntry: readonly string[]): BuildFaceConfig {
  const packageDir = presetPackageDir(packageDirOrId)
  const lib = clientLibraryConfig(readPackageManifest(packageDir), libEntry, {}, packageDir)
  return clientOnly([lib])
}

/**
 * Select arbitrary package-local configs only during the Client pass.
 * @param configs - Node-side configs emitted after Client tsc.
 * @returns ENV-selected tsdown config for the Client build face.
 */
export function clientOnly(configs: readonly UserConfig[]): BuildFaceConfig {
  return (inlineConfig, meta) => readBuildFace(inlineConfig, meta) === 'host'
    ? [SKIP_WORKSPACE_BUILD]
    : [...configs]
}

interface ClientBundleOptions {
  /** Emit the Node-side artifacts during the Host pass instead of the Client pass. */
  readonly hostPhase?: boolean
  /** Emit independent ESM `client.node.js` and browser-factory `client.browser.js` from the same Client entry. */
  readonly dualClient?: boolean
  /** Additional Node-side configs emitted alongside the package library. */
  readonly companions?: readonly UserConfig[]
  /** Overrides for the package's primary Node-side library config. */
  readonly lib?: UserConfig
  /**
   * Optional legal or attribution text selected by emitted client filename. The preset prepends it after
   * minification, so its comment lines reach the artifact byte for byte.
   */
  readonly clientBanner?: (fileName: string) => string | undefined
  /**
   * Module ids this package provides to every other bundle of the page, such as `react`, each with the source file
   * that re-exports it. The file becomes a package-local chunk named after itself, beside `client.js`. The package
   * must declare `dsh.client.immediately: true`: a consumer requires a provided id synchronously and names no
   * supplier, so only the stage-one tier registers in time. Each source and compiled input must belong to one id,
   * including when the paths traverse symbolic links.
   */
  readonly provides?: Readonly<Record<string, string>>
}

type BuildFaceConfig = (
  inlineConfig: Pick<UserConfig, 'env'>,
  meta?: TsdownBuildFaceMeta,
) => UserConfig[]

function clientLibraryConfig(
  manifest: PackageManifest,
  libEntry: readonly string[],
  overrides: UserConfig = {},
  packageDir: string = REPOSITORY_ROOT,
): UserConfig {
  let externals: readonly RegExp[] | undefined
  const isProductionDependency = (specifier: string): boolean =>
    matchesSpecifier(externals ??= productionExternals(manifest), specifier)
  return {
    name: manifest.name,
    entry: [...libEntry],
    outDir: 'lib',
    format: ['esm'],
    platform: 'node',
    target: 'es2024',
    fixedExtension: false,
    dts: false,
    clean: false,
    // The Node half inlines `@sdkwork/*` (see {@link productionExternals}), so
    // it resolves sibling imports (roots, subpaths, unscoped members) to pinned
    // source and reaches third-party packages through this package's own
    // install plus the repository install, identically on the release runner
    // and in local checkouts.
    inputOptions: {
      resolve: {
        modules: sdkworkResolveModules(packageDir),
        conditionNames: [
          (process.env.NODE_ENV ?? 'production') === 'development' ? 'development' : 'production',
          'browser', 'import', 'module', 'default',
        ],
      },
    },
    plugins: [sdkworkSiblingResolver(manifest.name)],
    // Public client build values are fixed into the Node half as they are into the browser half.
    define: clientBuildValueDefines(process.env),
    deps: {
      // The Node half runs from a real install: a production dependency is on
      // disk there and stays an import, everything else inlines. Stating both
      // halves takes the artifact off tsdown's getProductionDeps fallback, where
      // moving a dependency between npm sections silently re-bundles it.
      // Builtins keep tsdown's own handling (neither side claims them).
      neverBundle: isProductionDependency,
      alwaysBundle: (specifier: string) => !isBuiltin(specifier) && !isProductionDependency(specifier),
    },
    ...overrides,
  }
}

/** The slice of the rolldown plugin context the stylesheet plugin uses. */
interface AssetEmitter {
  emitFile(file: {
    type: 'asset'
    fileName: string
    source: Uint8Array
    originalFileName: string
  }): string
}

/** The slice of the rolldown plugin context that emits and watches one package asset. */
interface AssetContext extends AssetEmitter {
  addWatchFile(id: string): void
}

function staticLinkedConfig(
  id: string, entry: string, outputName = basename(entry, '.js'),
): UserConfig {
  const emitted = new Set<string>()
  const isolation = clientInputIsolation(id)
  return {
    name: id,
    entry: { [outputName]: entry },
    outDir: 'lib',
    format: ['esm'],
    platform: 'browser',
    target: 'es2024',
    // Resolve the mode before this intermediate bundle removes conditional branches.
    define: { 'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production') },
    fixedExtension: false,
    dts: false,
    clean: false,
    // The shell compiles this artifact, so its map is the only path from a
    // browser stack frame back to the TSX (tsc emits the lib/types half).
    sourcemap: true,
    outputOptions: {
      sourcemapExcludeSources: false,
      sourcemapPathTransform: isolation.sourcePath,
    },
    plugins: [{
      // Resolve before tsdown's dependency plugin so the shell retains bare
      // imports independently of npm dependency sections. The name also marks
      // this config for the static assembly roster.
      name: STATIC_LINKED_PLUGIN,
      resolveId: {
        order: 'pre' as const,
        handler(source: string, importer: string | undefined) {
          // An entry arrives without an importer and must stay internal.
          if (importer === undefined) return null
          return isBareSpecifier(source) ? { id: source, external: true } : null
        },
      },
    }, tscSourceMapPlugin(), isolation.plugin, {
      // Preserve stylesheet imports for the shell's final CSS build.
      name: 'dsh-css-asset',
      async resolveId(this: AssetEmitter, source: string, importer: string | undefined) {
        if (!source.endsWith('.css') || importer === undefined) return null
        const { file, fileName } = stylesheetAsset(source, importer)
        if (!emitted.has(fileName)) {
          emitted.add(fileName)
          // originalFileName also puts the physical sheet in the watch graph.
          this.emitFile({ type: 'asset', fileName, source: await readFile(file), originalFileName: file })
        }
        // Every emitted chunk sits at the lib/ root, so the src-relative name
        // is what resolves from there. Rolldown keeps relative externals as
        // written instead of re-normalizing them.
        return { id: `./${fileName}`, external: true }
      },
    }],
  }
}

/**
 * An ordinary ESM library with one more export, the {@link STATIC_MODULE_MANIFEST_EXPORT} manifest. Every import stays
 * for the shell build, including third-party stylesheets; one that names a module-table entry also leaves a `require`
 * call in the manifest factory, as in a dynamic bundle, so Modules records the dependency. The package's own CSS
 * imports become the manifest's deferred stylesheet metadata instead of installing styles.
 */
function staticManifestConfig(id: string, packageDir: string, entry: string): UserConfig {
  const config = staticLinkedConfig(id, entry, 'index')
  const styles = new Map<string, CompiledClientStyle>()
  const imports = new Map<string, string>()
  const emitted = new Set<string>()
  const sourceRoot = realDirectory(resolvePath(packageDir, 'src'))
  const resource = (context: AssetContext, file: string): string => {
    const real = realpathSync(file)
    context.addWatchFile(real)
    const local = pathBelow(sourceRoot, real)
    if (local !== undefined) {
      const name = local.split(sep).join('/')
      if (!emitted.has(name)) {
        emitted.add(name)
        context.emitFile({ type: 'asset', fileName: name, source: readFileSync(real), originalFileName: real })
      }
      return `new URL(${JSON.stringify(`./${name}`)}, import.meta.url).href`
    }
    let directory = dirname(real)
    while (dirname(directory) !== directory) {
      const manifestPath = join(directory, 'package.json')
      if (existsSync(manifestPath)) {
        const owner = JSON.parse(readFileSync(manifestPath, 'utf8')) as { name?: string }
        if (typeof owner.name === 'string') {
          const specifier = `${owner.name}/${relative(directory, real).split(sep).join('/')}?url`
          let binding = imports.get(specifier)
          if (binding === undefined) {
            binding = `__dshStaticAsset${imports.size}`
            imports.set(specifier, binding)
          }
          return binding
        }
      }
      directory = dirname(directory)
    }
    throw new Error(`tsdown: ${id}: asset ${file} has no package owner`)
  }
  const css: TsdownPlugin = {
    name: 'dsh-static-css-metadata',
    buildStart() { styles.clear(); imports.clear(); emitted.clear() },
    resolveId: {
      order: 'pre',
      handler(source, importer) {
        if (importer === undefined) return null
        const file = source.endsWith(INLINE_CSS_QUERY) ? source.slice(0, -INLINE_CSS_QUERY.length) : source
        // A third-party stylesheet stays a bare import, so the shell's Vite build applies its own processing.
        if (!file.endsWith('.css') || isBareSpecifier(file)) return null
        const resolved = sourceAssetPath(file, importer)
        return (source.endsWith(INLINE_CSS_QUERY) ? INLINE_CSS_VIRTUAL_PREFIX : CSS_VIRTUAL_PREFIX) + resolved + CSS_VIRTUAL_SUFFIX
      },
    },
    async load(virtualId) {
      const inline = virtualId.startsWith(INLINE_CSS_VIRTUAL_PREFIX)
      if (!inline && !virtualId.startsWith(CSS_VIRTUAL_PREFIX)) return null
      const file = virtualId.slice((inline ? INLINE_CSS_VIRTUAL_PREFIX : CSS_VIRTUAL_PREFIX).length, -CSS_VIRTUAL_SUFFIX.length)
      this.addWatchFile(file)
      const references = new Map<string, string>()
      const nonce = randomBytes(8).toString('hex')
      const rewrite = (url: Url): Url | undefined => {
        if (url.url === '' || url.url.startsWith('#') || url.url.startsWith('/') || URL_SCHEME.test(url.url)) return undefined
        const parts = /^([^?#]+)(.*)$/.exec(url.url)!
        const expression = resource(this, resolvePath(dirname(file), decodeURIComponent(parts[1]!)))
        const marker = `__dshStaticCss_${nonce}_${references.size}__`
        references.set(marker, parts[2] === '' ? expression : `(${expression} + ${JSON.stringify(parts[2])})`)
        return { ...url, url: marker }
      }
      const result = transform({ filename: file, code: await readFile(file), minify: true,
        ...(file.endsWith('.module.css') ? { cssModules: { pattern: '[hash]_[local]' } } : {}),
        visitor: {
          Url: rewrite,
          Image(image) {
            if (image.type !== 'image-set') return undefined
            return { ...image, value: { ...image.value, options: image.value.options.map(option => {
              const url = option.image.type === 'url' ? rewrite(option.image.value) : undefined
              return url === undefined ? option : { ...option, image: { type: 'url' as const, value: url } }
            }) } }
          },
        },
      })
      const text = result.code.toString()
      const pieces: string[] = []
      let last = 0
      if (references.size > 0) for (const match of text.matchAll(new RegExp([...references.keys()].join('|'), 'gu'))) {
        pieces.push(JSON.stringify(text.slice(last, match.index)), references.get(match[0])!)
        last = match.index + match[0].length
      }
      pieces.push(JSON.stringify(text.slice(last)))
      const expression = pieces.join(' + ')
      if (inline) return `export default ${expression};`
      const classMap = Object.fromEntries(Object.entries(result.exports ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => [key, value.name]))
      styles.set(virtualId, compiledClientStyle(id, packageDir, file, expression))
      return { code: `export default ${JSON.stringify(classMap)};`, moduleSideEffects: 'no-treeshake' }
    },
  }
  const envelope: TsdownPlugin = {
    name: 'dsh-static-module-manifest',
    renderChunk(code, chunk) {
      if (!chunk.isEntry) throw new Error(`tsdown: ${id}: static module unexpectedly emitted ${chunk.fileName}`)
      const output = new Rolldown.RolldownMagicString(code)
      const imported: string[] = []
      const getters: string[] = []
      const stars: string[] = []
      // Each module-table import also leaves a require in the factory, so Modules records the dependency.
      const required = new Set<string>()
      const table = (specifier: string): void => {
        if (coversRequest(PLATFORM_REQUESTS, specifier)) required.add(specifier)
      }
      let exportObject = '__dshModuleExports'
      while (code.includes(exportObject)) exportObject += '_'
      const key = (name: { type: string; name?: string; value?: unknown }): string => name.type === 'Identifier' ? name.name! : String(name.value)
      const getter = (exported: string, value: string): void => {
        if (exported === STATIC_MODULE_MANIFEST_EXPORT) throw new Error(`tsdown: ${id}: ${exported} is reserved for the module manifest`)
        getters.push(`${JSON.stringify(exported)}: { enumerable: true, get: () => ${value} }`)
      }
      // The ordinary exports stay as written; the manifest factory returns live views of the same bindings.
      for (const statement of this.parse(code).body) {
        if (statement.type === 'ImportDeclaration') {
          table(String(statement.source.value))
        } else if (statement.type === 'ExportNamedDeclaration') {
          if (statement.declaration !== null) throw new Error(`tsdown: ${id}: unsupported generated declaration export`)
          let source: string | undefined
          if (statement.source !== null) {
            table(String(statement.source.value))
            source = `__dshReexport${imported.length}`
            imported.push(`import * as ${source} from ${JSON.stringify(String(statement.source.value))};`)
          }
          for (const specifier of statement.specifiers) {
            getter(key(specifier.exported), source === undefined ? key(specifier.local) : `${source}[${JSON.stringify(key(specifier.local))}]`)
          }
        } else if (statement.type === 'ExportAllDeclaration') {
          table(String(statement.source.value))
          const binding = `__dshReexport${imported.length}`
          imported.push(`import * as ${binding} from ${JSON.stringify(String(statement.source.value))};`)
          if (statement.exported !== null) getter(key(statement.exported), binding)
          else stars.push(binding)
        } else if (statement.type === 'ExportDefaultDeclaration') {
          throw new Error(`tsdown: ${id}: unsupported generated default declaration`)
        }
      }
      for (const [source, binding] of imports) imported.push(`import ${binding} from ${JSON.stringify(source)};`)
      const resources = Object.keys(chunk.modules).flatMap(module => {
        const style = styles.get(module)
        return style === undefined ? [] : [`${JSON.stringify(style.path)}: { text: (context) => ${style.expression} }`]
      })
      if (imported.length > 0) output.prepend(`${imported.join('\n')}\n`)
      const starExports = stars.map(binding => `for (const key of Object.keys(${binding})) if (key !== 'default' && !Object.hasOwn(${exportObject}, key)) Object.defineProperty(${exportObject}, key, { enumerable: true, get: () => ${binding}[key] });`).join('\n')
      const metadata = resources.length === 0 ? '' : `, meta: () => ({ stylesheets: {${resources.join(',')}} })`
      const requires = [...required].map(specifier => `require(${JSON.stringify(specifier)});\n`).join('')
      output.append(`\nexport const ${STATIC_MODULE_MANIFEST_EXPORT} = { id: ${JSON.stringify(id)}, factory: (require) => {\n${requires}`
        + `const ${exportObject} = Object.defineProperties({}, {${getters.join(',')}});\n${starExports}\nreturn ${exportObject};\n}${metadata} };\n`)
      return output
    },
  }
  config.plugins = [css, ...(config.plugins as TsdownPlugin[]).filter(plugin => plugin.name !== 'dsh-css-asset'), envelope]
  return config
}

/** Whether a specifier names a package rather than a file next to its importer. */
function isBareSpecifier(specifier: string): boolean {
  return !specifier.startsWith('.') && !specifier.startsWith('\0') && !isAbsolute(specifier)
}

/**
 * Locate a stylesheet import against the package sources and name its emitted position.
 * @param source - relative import specifier as written in the source.
 * @param importer - absolute path of the importing module, emitted or source.
 * @returns the stylesheet on disk plus its `src`-relative name under `lib/`.
 */
function stylesheetAsset(source: string, importer: string): { readonly file: string, readonly fileName: string } {
  const file = sourceAssetPath(source, importer).replaceAll('/', sep)
  const sourceRoot = packageSourceRootFromImporter(importer)
  if (sourceRoot === undefined || !isUnderDirectory(file, sourceRoot)) {
    throw new Error(`tsdown: stylesheet ${file} is outside the package sources`)
  }
  return { file, fileName: relative(sourceRoot, file).split(sep).join('/') }
}

/** Whether a resolved asset path lives under the importing package's `src/` tree. */
export function isInImporterPackageSources(file: string, importer: string): boolean {
  const sourceRoot = packageSourceRootFromImporter(importer)
  return sourceRoot !== undefined && isUnderDirectory(file, sourceRoot)
}

/**
 * Whether a resolved asset path comes from an installed npm package
 * (`node_modules`). Third-party stylesheets (monaco-editor's editor chrome)
 * cannot go through rolldown's own CSS pipeline — the preset's virtual
 * modules deliberately replace it — so they join the same global-inline
 * injection the package sources use.
 */
export function isFromNodeModules(file: string): boolean {
  const normalized = file.replaceAll('/', sep)
  return normalized.includes(`${sep}node_modules${sep}`)
}

function isUnderDirectory(file: string, directory: string): boolean {
  const normalizedFile = file.replaceAll('/', sep)
  const normalizedDir = directory.replaceAll('/', sep)
  const prefix = normalizedDir.endsWith(sep) ? normalizedDir : `${normalizedDir}${sep}`
  return normalizedFile === normalizedDir || normalizedFile.startsWith(prefix)
}

/** The manifest fields the build faces read to name the package and state its own module edges. */
interface PackageManifest {
  /** Package name: the tsdown config name, the Client loader id, and the diagnostic subject. */
  readonly name: string
  /** Sections a real install materializes on disk next to the built package. */
  readonly dependencies?: Record<string, string>
  readonly peerDependencies?: Record<string, string>
  readonly optionalDependencies?: Record<string, string>
  /** Package exports; the browser face emits assets only while `./assets/*` publishes `lib/assets`. */
  readonly exports?: Readonly<Record<string, unknown>>
  readonly dsh?: { readonly client?: { readonly external?: unknown, readonly immediately?: unknown } }
}

/**
 * Read the manifest of the package whose config calls a preset. The caller
 * passes its directory because tsdown evaluates every package config with the
 * repository root as `process.cwd()` during a workspace build.
 * @param packageDir - the package's own directory.
 * @returns the parsed manifest.
 * @throws {Error} when `package.json` is unreadable, is not JSON, or declares no string name.
 */
function readPackageManifest(packageDir: string): PackageManifest {
  const manifestPath = resolvePath(packageDir, 'package.json')
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch (error) {
    throw new Error(
      `tsdown: cannot read ${manifestPath}; pass the package directory (the import.meta.dirname of its tsdown.config.ts)`,
      { cause: error },
    )
  }
  if (typeof parsed !== 'object' || parsed === null || !('name' in parsed) || typeof parsed.name !== 'string') {
    throw new Error(`tsdown: ${manifestPath} declares no string package name`)
  }
  return parsed as PackageManifest
}

/**
 * Resolve the directory of the package whose config calls a preset, from
 * either form a preset call site spells: the package's own directory, or its
 * package name. The fork's own `ui-sdkwork-*` configs pass the name, and a name
 * cannot be turned into a path through `process.cwd()` because tsdown evaluates
 * every package config with the repository root as cwd during a workspace
 * build, so a name is matched against the workspace manifests instead.
 *
 * FORK DIVERGENCE: upstream's presets take the directory only, so the asset
 * pipeline can read `src/client/assets/`. The fork's name-based call sites have
 * no directory to hand over, so presets that need the path resolve it here
 * rather than being unable to reach the assets.
 * @param subject - the package's own directory, or the name it declares.
 * @returns the package directory, absolute or relative to the repository root.
 * @throws {Error} when no workspace package declares the name.
 */
function presetPackageDir(subject: string): string {
  if (isAbsolute(subject) || existsSync(join(subject, 'package.json'))) return subject
  for (const manifestPath of globSync('packages/*/*/package.json', { cwd: REPOSITORY_ROOT })) {
    const manifest = JSON.parse(
      readFileSync(resolvePath(REPOSITORY_ROOT, manifestPath), 'utf8'),
    ) as PackageManifest
    if (manifest.name === subject) return dirname(resolvePath(REPOSITORY_ROOT, manifestPath))
  }
  throw new Error(`tsdown: no packages/*/*/package.json declares the name ${subject}`)
}

/**
 * Read the manifest of the package whose config calls a preset, from either
 * form a preset call site spells (see {@link presetPackageDir}).
 * @param subject - the package's own directory, or the name it declares.
 * @returns the parsed manifest.
 * @throws {Error} when a directory holds no readable manifest, or no workspace package declares the name.
 */
function presetManifest(subject: string): PackageManifest {
  return readPackageManifest(presetPackageDir(subject))
}

/**
 * External patterns for one package's Node half: its own production sections,
 * subpaths included. `@sdkwork/*` sibling packages are deliberately NOT
 * external: the loader module table does not serve them and the packaged
 * application does not install them, so a left-over require would throw at
 * boot — the Node half inlines them instead, resolving through the workspace
 * links exactly like the browser bundles do.
 * @param manifest - the package's own manifest.
 * @returns one `^name(/|$)` pattern per production dependency, name-sorted.
 */
function productionExternals(manifest: PackageManifest): readonly RegExp[] {
  const names = new Set([
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}),
    ...Object.keys(manifest.optionalDependencies ?? {}),
  ])
  return [...names]
    .filter(name => !name.startsWith('@sdkwork/'))
    .sort()
    .map(name => new RegExp(`^${escapeSpecifier(name)}(/|$)`))
}

/**
 * Module-table specifiers one `dsh.client` declaration requests, as declared.
 * {@link coversRequest} decides which import specifiers a request covers.
 * @param subject - package name, used in diagnostics.
 * @param declaration - the package's `dsh.client` object.
 * @returns the requested specifiers, empty when the package declares none.
 * @throws {Error} when `external` is not a string array.
 */
export function requestedExternals(
  subject: string,
  declaration: { readonly external?: unknown },
): ReadonlySet<string> {
  return new Set(optionalStringArray(subject, 'dsh.client.external', declaration.external) ?? [])
}

/**
 * Whether module-table requests cover one import specifier: the specifier itself is requested, or it ends in
 * `/client` and the specifier without that suffix is requested. The module table resolves a `<specifier>/client` it
 * does not hold exactly through {@link stripClientSuffix}, so a bundle that imports either spelling of a requested
 * row leaves both to the same module-table entry and never inlines a private copy.
 * @param requested - the baseline plus the package's explicit requests.
 * @param specifier - import specifier as the bundled code writes it.
 * @returns true when the specifier stays a module-table `require`.
 */
export function coversRequest(requested: ReadonlySet<string>, specifier: string): boolean {
  return requested.has(specifier) || requested.has(stripClientSuffix(specifier))
}

/**
 * Module-table specifiers one package requests. The shell baseline is implicit
 * for every dynamic bundle; `dsh.client.external` only adds package-specific
 * dynamic rows or subpaths.
 * @param manifest - the package's own manifest, whose `dsh.client` declaration adds requests.
 * @returns the baseline plus the package's explicit requests.
 */
function clientExternals(manifest: PackageManifest): ReadonlySet<string> {
  return new Set([
    ...CLIENT_EXTERNALS,
    ...PRELOADED_CLIENT_EXTERNALS,
    ...requestedExternals(manifest.name, manifest.dsh?.client ?? {}),
  ])
}

/** Escape a package name for literal use inside a RegExp source. */
function escapeSpecifier(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Whether an import specifier is the package a pattern names, or one of its subpaths. */
function matchesSpecifier(patterns: readonly RegExp[], specifier: string): boolean {
  return patterns.some(pattern => pattern.test(specifier))
}

/** One module id a package provides, with the file that re-exports it and the chunk that file becomes. */
interface ProvidedModule {
  /** Module id consumer bundles request. */
  readonly id: string
  /** Source file whose default export is the module, relative to the package directory. */
  readonly file: string
  /** Build input of {@link file}: the source itself, or its `lib/types` counterpart during the artifact pass. */
  readonly input: string
  /** Emitted chunk file of {@link file}. */
  readonly chunk: string
}

/**
 * The chunk of each module id a package provides, named after the file that re-exports it: `src/client/react.ts`
 * becomes `client.react.js` beside the entry file.
 * @param manifest - the package's own manifest.
 * @param packageDir - the package's own directory, the base of every provided file.
 * @param provided - module ids with their source files, as the `provides` option maps them.
 * @param chunkFile - the package's chunk file name for one chunk name.
 * @param fromSource - Whether this pass bundles sources, as the entry selection of {@link clientBundle} decides.
 * @returns each provided id with its source file, build input and chunk, in option order; undefined when the package
 * provides no module id.
 * @throws {Error} when the package does not declare `dsh.client.immediately: true`, an id names the package itself,
 * or a source file is missing.
 */
function providedModules(
  manifest: PackageManifest,
  packageDir: string,
  provided: Readonly<Record<string, string>> | undefined,
  chunkFile: (name: string) => string,
  fromSource: boolean,
): readonly ProvidedModule[] | undefined {
  const ids = Object.entries(provided ?? {})
  if (ids.length === 0) return undefined
  if (manifest.dsh?.client?.immediately !== true) {
    throw new Error(
      `tsdown: ${manifest.name}: the provides option requires dsh.client.immediately: true — a consumer requires a `
      + 'provided id synchronously and names no supplier, so only a package of the stage-one tier may provide',
    )
  }
  const modules: ProvidedModule[] = []
  for (const [id, file] of ids) {
    if (stripClientSuffix(id) === manifest.name) {
      throw new Error(`tsdown: ${manifest.name}: provides lists the package itself (${JSON.stringify(id)}), which its entry already answers`)
    }
    if (!existsSync(resolvePath(packageDir, file))) {
      throw new Error(`tsdown: ${manifest.name}: provided id ${JSON.stringify(id)} names a source file the package does not have (${file})`)
    }
    modules.push({
      id,
      file,
      input: fromSource ? file : resolvePath(packageDir, 'lib/types', relative('src', file).replace(/\.tsx?$/u, '.js')),
      chunk: chunkFile(basename(file, '.ts')),
    })
  }
  return modules
}

/** The static imports of a rendered or emitted chunk, by emitted file name. */
interface ChunkImports {
  readonly imports: readonly string[]
}

/**
 * Package-local chunks one chunk requires synchronously.
 * @param chunk - Rendered or emitted chunk.
 * @returns The `client.<name>.js` file names among its static imports.
 */
function localImports(chunk: ChunkImports): string[] {
  return chunk.imports.filter(file => CLIENT_CHUNK_FILE.test(file))
}

/**
 * Package-local chunks reachable through synchronous requires, dependencies before their dependents.
 * @param chunks - Chunks of one output by file name.
 * @param start - Chunk whose synchronous requires are followed; not part of the result.
 * @returns The reachable chunk file names.
 */
function localClosure(chunks: Readonly<Record<string, ChunkImports>>, start: string): string[] {
  const order: string[] = []
  const seen = new Set([start])
  const visit = (file: string): void => {
    for (const dependency of localImports(chunks[file] ?? { imports: [] })) {
      if (seen.has(dependency)) continue
      seen.add(dependency)
      visit(dependency)
      order.push(dependency)
    }
  }
  visit(start)
  return order
}

/**
 * Chunks the entry file carries: those the entry requires synchronously, dependencies before their dependents.
 * @param chunks - Chunks of one output by file name.
 * @param entryFileName - The package entry's emitted file name.
 * @returns The carried chunk file names.
 */
function carriedChunks(
  chunks: Readonly<Record<string, ChunkImports>>,
  entryFileName: string,
): string[] {
  return localClosure(chunks, entryFileName)
}

/**
 * Match Rolldown's module ids even when a package directory is a symbolic link.
 * @param parts - Path segments of a provided file or its importer.
 * @returns The real path for files and the resolved path for virtual or missing inputs.
 */
function realModulePath(...parts: string[]): string {
  const file = resolvePath(...parts)
  return existsSync(file) ? realpathSync(file) : file
}

/**
 * Resolve every import of a provided module id to the chunk of the file that re-exports it, and record which modules
 * require it. The file that provides the id keeps its own import, which Rolldown bundles into that chunk; every other
 * importer requires the chunk instead of a second copy of the module. The `paths` output option renders the id as
 * that chunk file.
 * @param packageName - Package name for duplicate provider diagnostics.
 * @param provided - Provided module ids with their source files and chunks.
 * @param packageDir - the package's own directory, the base of every provided file.
 * @returns The resolving plugin, and the record of the provided ids each module imports.
 * @throws {Error} when two ids share a source file or compiled input.
 */
function providedExternalPlugin(
  packageName: string,
  provided: readonly ProvidedModule[] | undefined,
  packageDir: string,
): { plugin: TsdownPlugin; imported: ReadonlyMap<string, ReadonlySet<string>> } {
  const ids = new Set(provided?.map(module => module.id) ?? [])
  const owners = new Map<string, string>()
  if (provided !== undefined) {
    // Both the source and its `lib/types` counterpart can supply the same module.
    for (const { id: provide, input, file } of provided) {
      for (const path of [file, input]) {
        const key = realModulePath(packageDir, path)
        const owner = owners.get(key)
        if (owner !== undefined && owner !== provide) {
          throw new Error(`tsdown: ${packageName}: provided id ${JSON.stringify(provide)} reuses the file of an earlier id (${file})`)
        }
        owners.set(key, provide)
      }
    }
  }
  /** Provided ids each module imports, keyed by module id. */
  const imported = new Map<string, Set<string>>()
  return {
    imported,
    plugin: {
      name: 'dsh-client-provided-external',
      buildStart() { imported.clear() },
      resolveId: {
        // Answer before any other resolver, so which plugin sees the id first cannot change the rule.
        order: 'pre',
        handler(source: string, importer: string | undefined) {
          if (!ids.has(source)) return null
          if (importer !== undefined && owners.get(realModulePath(importer)) === source) return null
          if (importer !== undefined) imported.set(importer, new Set(imported.get(importer)).add(source))
          return { id: source, external: true }
        },
      },
    },
  }
}

/** Trailing source-map reference of one emitted chunk, removed when the chunk moves into the entry file. */
const CHUNK_SOURCEMAP_COMMENT = /\n\/\/# sourceMappingURL=\S+\s*$/u

/**
 * Render package-local chunk requests for the Client module loader. A dynamic import becomes `require.async`
 * with a `deps` prefetch hint naming the target's synchronous chunk closure; the chunks the entry requires
 * synchronously, transitively, move into the entry file ahead of its own registration. A dynamic import of such a
 * chunk keeps Rolldown's synchronous `require` inside a resolved promise: the entry file registers the chunk before
 * any code of the package runs, and the chunk has no file left to download.
 * @param entryFileName - The package entry's emitted file name.
 * @param provided - Provided module ids with their chunks, which the build must emit as entries of those names.
 * @returns The rendering plugin.
 */
function asyncChunkRequirePlugin(entryFileName: string, provided: readonly ProvidedModule[] | undefined): TsdownPlugin {
  return {
    name: 'dsh-client-async-chunk-require',
    renderChunk(code, chunk, outputOptions, meta) {
      if (outputOptions.format !== 'cjs') return null
      // The loader keys the entry by its package id, so a chunk has no relative specifier that reaches it.
      if (chunk.fileName !== entryFileName && [...chunk.imports, ...chunk.dynamicImports.map(file => file.replace(/^\.\//u, ''))].includes(entryFileName)) {
        throw new Error(
          `client bundle compiler: ${chunk.fileName} imports the package entry ${entryFileName}; `
          + 'move the code it shares with the entry into a module that both import',
        )
      }
      const transformed = new Rolldown.RolldownMagicString(code)
      const colocated = new Set(carriedChunks(meta.chunks, entryFileName))
      for (const dynamicImport of chunk.dynamicImports) {
        const fileName = dynamicImport.startsWith('./') ? dynamicImport.slice(2) : dynamicImport
        if (!CLIENT_CHUNK_FILE.test(fileName) || colocated.has(fileName)) continue
        const specifier = `./${fileName}`
        const expression = new RegExp(
          `Promise\\.resolve\\(\\)\\.then\\(\\(\\)\\s*=>\\s*require\\((['"])${escapeSpecifier(specifier)}\\1\\)\\)`,
          'gu',
        )
        const matches = [...code.matchAll(expression)]
        if (matches.length === 0) {
          throw new Error(`client bundle compiler: dynamic chunk ${JSON.stringify(specifier)} has no generated import expression`)
        }
        const preload = localClosure(meta.chunks, fileName).filter(file => !colocated.has(file)).map(file => `./${file}`)
        const call = preload.length === 0
          ? `require.async(${JSON.stringify(specifier)})`
          : `require.async(${JSON.stringify(specifier)}, { deps: ${JSON.stringify(preload)} })`
        for (const match of matches) {
          transformed.overwrite(match.index, match.index + match[0].length, call)
        }
      }
      return transformed.hasChanged() ? transformed : null
    },
    generateBundle: {
      // After every other check, so input isolation still reads each chunk's own modules and imports.
      order: 'post',
      handler(_options, bundle) {
        const entry = bundle[entryFileName]
        if (entry?.type !== 'chunk') return
        const chunks: Record<string, Rolldown.OutputChunk> = {}
        for (const output of Object.values(bundle)) if (output.type === 'chunk') chunks[output.fileName] = output
        if (provided !== undefined) {
          for (const { chunk, id: provide } of provided) {
            // The entry registration names each provided chunk by the file it re-exports; a renamed file would lie.
            if (chunks[chunk]?.isEntry !== true) {
              throw new Error(`client bundle compiler: ${entryFileName} provides ${JSON.stringify(provide)} through ${chunk}, which the build did not emit as that file's chunk`)
            }
          }
        }
        const colocated = carriedChunks(chunks, entryFileName)
        if (colocated.length === 0) return
        // Each chunk keeps its own registration, so the entry file registers them before the entry.
        const prefix = colocated.map(file => `${chunks[file]!.code.replace(CHUNK_SOURCEMAP_COMMENT, '')}\n`).join('')
        entry.code = prefix + entry.code
        // The moved chunks have no mappings; the entry's own lines move down by the inserted line count.
        const shift = ';'.repeat(prefix.split('\n').length - 1)
        if (entry.map !== null) entry.map.mappings = shift + entry.map.mappings
        const mapAsset = bundle[`${entryFileName}.map`]
        if (mapAsset?.type === 'asset' && typeof mapAsset.source === 'string') {
          const map = JSON.parse(mapAsset.source) as { mappings: string }
          map.mappings = shift + map.mappings
          mapAsset.source = JSON.stringify(map)
        }
        for (const file of colocated) {
          delete bundle[file]
          delete bundle[`${file}.map`]
        }
      },
    },
    async writeBundle(outputOptions, bundle) {
      const entry = bundle[entryFileName]
      if (entry === undefined || outputOptions.dir === undefined) return
      const entryPath = resolvePath(outputOptions.dir, entry.fileName)
      const current = await stat(entryPath)
      const completedAt = new Date(Math.max(Date.now(), current.mtimeMs + 1))
      await utimes(entryPath, current.atime, completedAt)
    },
  }
}

/** Emitted asset directory below the browser config's `lib` outDir, published as {@link PACKAGE_ASSET_FILES_ENTRY}. */
const ASSET_OUTPUT_DIR = posix.relative('lib', PACKAGE_ASSET_FILES_ENTRY)

/** Characters the asset route rejects in a decoded path segment, because Node resolves export subpaths as URL text. */
const UNSERVABLE_ASSET_SEGMENT = /[%#?\\\0]/

/** A `url()` value with a scheme, such as `data:` or `https:`, which names no package file. */
const URL_SCHEME = /^[a-z][a-z\d+.-]*:/i

/**
 * Free identifier an asset reference compiles to before rendering; the CommonJS
 * render turns each call into `require.asset(...)`, the module loader's
 * synchronous asset resolver, which returns the reference unchanged unless its
 * carrier maps it. The fixed hexadecimal suffix keeps plugin strings that happen
 * to contain the shorter prefix out of that rewrite, and keeps the source maps
 * that carry the loaded module text byte-stable across builds.
 */
const PACKAGE_ASSET_CALL = '__dshPackageAsset_5f8e2c1a9b7d'

/** Compile one asset reference into the resolver call. */
function packageAssetCall(reference: string): string {
  return `${PACKAGE_ASSET_CALL}(${JSON.stringify(reference)})`
}

/**
 * Compile stylesheet text into a JavaScript expression that passes each package-asset
 * reference the `url()` rewrite inserted through the resolver call. The rewrite writes
 * a placeholder of letters, digits, and underscores, which lightningcss never escapes,
 * with a per-stylesheet random part that stylesheet text cannot contain by chance.
 * A placeholder may appear several times or not at all, as when minification copies
 * or drops a declaration.
 * @param css - stylesheet text after the rewrite.
 * @param references - reference of each placeholder the rewrite inserted into this stylesheet.
 * @param resolver - Resolver expression in the generated factory's execution context.
 * @returns a string literal, or a concatenation of literals and resolver calls.
 */
function stylesheetSource(css: string, references: ReadonlyMap<string, string>, resolver = PACKAGE_ASSET_CALL): string {
  if (references.size === 0) return JSON.stringify(css)
  const parts: string[] = []
  let last = 0
  for (const match of css.matchAll(new RegExp([...references.keys()].join('|'), 'gu'))) {
    const reference = JSON.stringify(references.get(match[0]) as string)
    parts.push(JSON.stringify(css.slice(last, match.index)), `${resolver}(${reference})`)
    last = match.index + match[0].length
  }
  parts.push(JSON.stringify(css.slice(last)))
  return parts.join(' + ')
}

/**
 * Wrap compiled stylesheet text in the fork's runtime injector: a side-effect
 * module that appends one `<style data-plugin>` tag per stylesheet, guarded by
 * the `data-plugin-css` id so a re-executed module table entry does not stack
 * duplicate sheets. The module-table runtime serves these packages, so the
 * fork keeps this injection path instead of the upstream metadata record.
 * @param id - Importing package name, recorded on the tag for plugin teardown.
 * @param fileId - Physical stylesheet path; its basename forms the tag id.
 * @param css - Compiled stylesheet expression from {@link stylesheetSource}.
 * @param classMap - Optional CSS-module class map exported as the default.
 * @returns Source text of the generated injector module.
 */
function styleInjectionModule(
  id: string,
  fileId: string,
  css: string,
  classMap?: Readonly<Record<string, string>>,
): string {
  const source = [
    `const css = ${css};`,
    `const tagId = ${JSON.stringify(`${id}/${basename(fileId)}`)};`,
    'if (typeof document !== \'undefined\' && document.querySelector(\'style[data-plugin-css=\' + JSON.stringify(tagId) + \']\') === null) {',
    '  const tag = document.createElement(\'style\');',
    `  tag.dataset.plugin = ${JSON.stringify(id)};`,
    '  tag.dataset.pluginCss = tagId;',
    '  tag.textContent = css;',
    '  document.head.appendChild(tag);',
    '}',
  ]
  source.push(classMap === undefined ? 'export {};' : `export default ${JSON.stringify(classMap)};`)
  return source.join('\n')
}

/** One stylesheet's `url()` rewrite: the lightningcss options and the references they insert while transforming. */
interface StylesheetAssets {
  /** lightningcss options; empty when the stylesheet belongs neither to the package's own `src` nor to a dependency package. */
  readonly options: { readonly visitor?: Visitor<CustomAtRules> }
  /** Reference of each placeholder inserted during the transform that uses {@link options}. */
  readonly references: ReadonlyMap<string, string>
  /** Rewrite the stylesheet source before the transform that uses {@link options}. */
  readonly prepare: (code: Uint8Array) => Uint8Array
}

/** Directory whose files one stylesheet may publish as package assets, and their path prefix below `lib/assets/`. */
interface AssetBase {
  /** Real directory path, or undefined when it does not exist. */
  readonly dir: string | undefined
  /** Prefix of the emitted asset path below `lib/assets/`. */
  readonly prefix: string
  /** Allowed location named in the diagnostic for a file outside {@link dir}. */
  readonly label: string
}

/**
 * Find the dependency package that owns a file outside the package's own sources.
 * @param ownDir - Real directory of the package being built.
 * @param file - Real file path.
 * @returns The nearest package directory above the file that declares a name, with that name; undefined when it is
 *   the package being built or no named package owns the file.
 */
function dependencyPackageOf(ownDir: string, file: string): { readonly dir: string, readonly name: string } | undefined {
  let directory = dirname(file)
  while (dirname(directory) !== directory) {
    const manifestPath = join(directory, 'package.json')
    if (existsSync(manifestPath)) {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { name?: string }
      if (typeof manifest.name === 'string') return directory === ownDir ? undefined : { dir: directory, name: manifest.name }
    }
    directory = dirname(directory)
  }
  return undefined
}

/**
 * Keep only the first `url()` source of every `@font-face` rule, the source a browser that supports it loads, so a
 * dependency stylesheet publishes one font file per face. Other sources, such as `local()`, stay.
 * @param filename - Stylesheet path, used in diagnostics.
 * @param code - Stylesheet source.
 * @returns The stylesheet with at most one `url()` source per font face.
 */
function firstFontSources(filename: string, code: Uint8Array): Uint8Array {
  return transform({
    filename,
    code,
    visitor: { Rule: { 'font-face'(rule) {
      let changed = false
      for (const property of rule.value.properties) {
        if (property.type !== 'source') continue
        const first = property.value.find(source => source.type === 'url')
        const kept = property.value.filter(source => source.type !== 'url' || source === first)
        if (kept.length === property.value.length) continue
        changed = true
        // lightningcss reports a source without format() as `format: null` but accepts it back only without the field.
        property.value = kept.map((source) => {
          if (source.type !== 'url' || source.value.format !== null) return source
          const { format: _absent, ...value } = source.value
          return { ...source, value }
        })
      }
      return changed ? rule : undefined
    } } },
  }).code
}

/** Browser-face package assets: the import plugin and the stylesheet `url()` rewrite share one per-build emission record. */
interface PackageAssets {
  /** `dsh-package-asset`: resolves asset imports, emits referenced files, and prunes stale `lib/assets` files after writing. */
  readonly plugin: TsdownPlugin
  /**
   * Select the lightningcss options that rewrite one stylesheet's relative `url()` values.
   * @param context - plugin context of the stylesheet loader, which emits each referenced asset.
   * @param stylesheet - physical stylesheet path.
   * @returns a `url()` visitor when the stylesheet lies inside the package's own `src` or inside a dependency
   *   package, otherwise no options; the references the visitor inserts; and the source rewrite, which keeps the
   *   first font source of a dependency stylesheet and leaves other stylesheets unchanged.
   * @throws {Error} from the visitor when a relative `url()` does not name a publishable package asset.
   */
  urlRewrite(context: AssetContext, stylesheet: string): StylesheetAssets
}

/**
 * Build the package-asset rules of one dynamic browser bundle. A file that the
 * package's own sources reference must lie under its `src/client/assets/`; a
 * file that a dependency package's stylesheet references must lie inside that
 * dependency package and is emitted under `vendor/<dependency name>/` at its
 * path within the dependency. Either file must have a supported extension, and
 * the package must publish the `./assets/*` export; it is emitted once per build
 * under `lib/assets/` at its relative path with the content revision inserted
 * before the extension, and the reference compiles to the module loader's
 * synchronous resolver call on its document-relative URL.
 * A one-shot build deletes files under `lib/assets/` that it did not emit; a
 * watch build keeps them for pages still running an earlier generation.
 * @param manifest - the package's own manifest, naming the URL owner and declaring the asset export.
 * @param packageDir - the package's own directory.
 * @returns the plugin and stylesheet visitor sharing the per-build emission record.
 */
function packageAssets(manifest: PackageManifest, packageDir: string): PackageAssets {
  const name = manifest.name
  const sourceDir = resolvePath(packageDir, 'src')
  const assetsDir = resolvePath(sourceDir, 'client', 'assets')
  /** Reference of every asset emitted in the current build, keyed by its real path. */
  const references = new Map<string, string>()
  const ownAssets = (): AssetBase => ({ dir: realDirectory(assetsDir), prefix: '', label: 'src/client/assets; move the asset there' })

  const reference = (context: AssetContext, file: string, base: AssetBase = ownAssets()): string => {
    let realPath: string
    try {
      realPath = realpathSync(file)
    } catch (error) {
      throw new Error(`tsdown: ${name}: cannot resolve asset ${file}`, { cause: error })
    }
    const emitted = references.get(realPath)
    if (emitted !== undefined) return emitted
    const below = pathBelow(base.dir, realPath)
    if (below === undefined) throw new Error(`tsdown: ${name}: ${file} is outside ${base.label}`)
    const assetPath = base.prefix + below.split(sep).join('/')
    if (assetPath.split('/').some(segment => UNSERVABLE_ASSET_SEGMENT.test(segment) || segment.toLowerCase() === 'node_modules')) {
      throw new Error(`tsdown: ${name}: ${file} has a node_modules path segment or one containing %, #, ?, \\ or NUL, which the asset route cannot serve; rename it`)
    }
    const extension = posix.extname(assetPath)
    if (extension !== extension.toLowerCase()) {
      throw new Error(`tsdown: ${name}: ${file} has an uppercase extension; asset imports are typed by lowercase extensions, so rename it`)
    }
    if (manifest.exports?.[PACKAGE_ASSET_EXPORT] !== PACKAGE_ASSET_EXPORT_TARGET) {
      throw new Error(
        `tsdown: ${name}: ${file} needs package.json exports ${JSON.stringify({ [PACKAGE_ASSET_EXPORT]: PACKAGE_ASSET_EXPORT_TARGET })} `
        + `and ${JSON.stringify(PACKAGE_ASSET_FILES_ENTRY)} in files`,
      )
    }
    if (packageAssetMediaType(assetPath) === undefined) {
      throw new Error(`tsdown: ${name}: ${file} is not a supported asset; supported extensions: ${[...PACKAGE_ASSET_MEDIA_TYPES.keys()].join(', ')}`)
    }
    const bytes = readFileSync(realPath)
    const emittedPath = packageAssetRevisionedPath(assetPath, packageAssetRevision(bytes))
    context.emitFile({ type: 'asset', fileName: `${ASSET_OUTPUT_DIR}/${emittedPath}`, source: bytes, originalFileName: realPath })
    context.addWatchFile(realPath)
    const url = packageAssetReference(name, emittedPath)
    references.set(realPath, url)
    return url
  }

  return {
    plugin: {
      name: 'dsh-package-asset',
      buildStart() { references.clear() },
      resolveId(source, importer) {
        if (importer === undefined || packageAssetMediaType(source) === undefined) return null
        return sourceAssetPath(source, importer)
      },
      load(id) {
        if (!isAbsolute(id) || packageAssetMediaType(id) === undefined) return null
        return `export default ${packageAssetCall(reference(this, id))};`
      },
      renderChunk(code, _chunk, outputOptions) {
        if (outputOptions.format !== 'cjs' || !code.includes(PACKAGE_ASSET_CALL)) return null
        const transformed = new Rolldown.RolldownMagicString(code)
        for (const match of code.matchAll(new RegExp(`\\b${PACKAGE_ASSET_CALL}\\(`, 'gu'))) {
          transformed.overwrite(match.index, match.index + match[0].length, 'require.asset(')
        }
        return transformed
      },
      async writeBundle(outputOptions, bundle) {
        // A watch rebuild keeps earlier files: the Host still serves the previous
        // bundle generation, and pages running it request those asset names.
        if (this.meta.watchMode || outputOptions.dir === undefined) return
        const outDir = outputOptions.dir
        const assets = resolvePath(outDir, ASSET_OUTPUT_DIR)
        if (!existsSync(assets)) return
        await pruneDirectory(assets, file => relative(outDir, file).split(sep).join('/') in bundle)
      },
    },
    urlRewrite(context, stylesheet) {
      const inserted = new Map<string, string>()
      const nonce = randomBytes(6).toString('hex')
      const realStylesheet = realpathSync(stylesheet)
      let assetBase: AssetBase
      let prepare = (code: Uint8Array): Uint8Array => code
      if (pathBelow(realDirectory(sourceDir), realStylesheet) !== undefined) {
        assetBase = ownAssets()
      } else {
        const dependency = dependencyPackageOf(realpathSync(packageDir), realStylesheet)
        if (dependency === undefined) return { options: {}, references: inserted, prepare }
        assetBase = { dir: dependency.dir, prefix: `vendor/${dependency.name}/`, label: `dependency ${dependency.name}` }
        prepare = code => firstFontSources(stylesheet, code)
      }
      const base = dirname(stylesheet)
      const rewrite = (url: Url): Url | undefined => {
        // Empty values, fragments, root-relative paths, schemes such as `data:`, and placeholders name no package file.
        if (url.url === '' || url.url.startsWith('#') || url.url.startsWith('/') || URL_SCHEME.test(url.url)) return undefined
        if (inserted.has(url.url)) return undefined
        if (/[#?]/u.test(url.url)) {
          throw new Error(`tsdown: ${name}: ${stylesheet} references ${JSON.stringify(url.url)}; a package asset url() takes no fragment or query`)
        }
        const placeholder = `__dshPackageAsset_${nonce}_${String(inserted.size)}__`
        inserted.set(placeholder, reference(context, resolvePath(base, url.url), assetBase))
        return { ...url, url: placeholder }
      }
      return {
        options: {
          visitor: {
            Url: url => rewrite(url),
            // lightningcss does not visit the urls inside image-set(), so its options are rewritten here.
            Image(image) {
              if (image.type !== 'image-set') return undefined
              const options = image.value.options.map((option) => {
                const url = option.image.type === 'url' ? rewrite(option.image.value) : undefined
                return url === undefined ? option : { ...option, image: { type: 'url' as const, value: url } }
              })
              return { ...image, value: { ...image.value, options } }
            },
          },
        },
        references: inserted,
        prepare,
      }
    },
  }
}

/** Real path of an existing directory, or undefined when it does not exist. */
function realDirectory(directory: string): string | undefined {
  return existsSync(directory) ? realpathSync(directory) : undefined
}

/**
 * Locate a real path strictly inside a real directory.
 * @param root - real directory path, or undefined when the directory does not exist.
 * @param file - real file path.
 * @returns the platform-separated path of `file` below `root`, or undefined when it is not inside.
 */
function pathBelow(root: string | undefined, file: string): string | undefined {
  if (root === undefined) return undefined
  const path = relative(root, file)
  return path === '' || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path) ? undefined : path
}

/**
 * Delete every file a predicate rejects below a directory, then every directory left empty.
 * @param directory - directory to prune; removed itself when nothing remains.
 * @param keep - whether a file path survives.
 * @returns whether the directory was removed.
 */
async function pruneDirectory(directory: string, keep: (file: string) => boolean): Promise<boolean> {
  let remaining = 0
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      if (!(await pruneDirectory(path, keep))) remaining++
    } else if (keep(path)) {
      remaining++
    } else {
      await rm(path)
    }
  }
  if (remaining > 0) return false
  await rmdir(directory)
  return true
}

/**
 * Reject asset imports in a Node Client face, which has no asset route.
 * @param id - package name, used in diagnostics.
 * @returns a plugin whose resolveId throws for every supported asset extension.
 */
function browserOnlyAssets(id: string): TsdownPlugin {
  return {
    name: 'dsh-package-asset-browser-only',
    resolveId(source) {
      if (packageAssetMediaType(source) === undefined) return null
      throw new Error(`tsdown: ${id}: asset imports are browser-only (${source})`)
    },
  }
}

/** Bundle the Client entry for plain Node independently of the Host entry and browser factory. */
function nodeClientConfig(manifest: PackageManifest, entry: string, packageDir: string): UserConfig {
  const isolation = clientInputIsolation(manifest.name)
  return clientLibraryConfig(manifest, [entry], {
    name: `${manifest.name}/client-node`,
    entry: { 'client.node': entry },
    sourcemap: true,
    inputOptions: {
      resolve: {
        modules: sdkworkResolveModules(packageDir),
        conditionNames: ['node', 'import', 'module', 'default'],
      },
    },
    plugins: [sdkworkSiblingResolver(manifest.name), browserOnlyAssets(manifest.name), tscSourceMapPlugin(), isolation.plugin],
    outputOptions: {
      entryFileNames: 'client.node.js',
      chunkFileNames: 'client.node.[name].js',
      sourcemapExcludeSources: false,
      sourcemapPathTransform: isolation.sourcePath,
    },
  })
}

function clientConfig(
  manifest: PackageManifest,
  packageDir: string,
  entry: string,
  fromSource: boolean,
  clientBanner?: (fileName: string) => string | undefined,
  dualClient = false,
  provides?: Readonly<Record<string, string>>,
): UserConfig {
  const id = manifest.name
  const entryFileName = dualClient ? 'client.browser.js' : 'client.js'
  const chunkFile = (name: string): string => dualClient ? `client.browser.${name}.js` : `client.${name}.js`
  const provided = providedModules(manifest, packageDir, provides, chunkFile, fromSource)
  /** The entry registration's `provides` field: each id answers with the exports of its chunk. */
  let providesField = ''
  if (provided !== undefined) {
    providesField = `, provides: {${provided.map(({ id: provide, chunk }) =>
      `${JSON.stringify(provide)}: (require) => require(${JSON.stringify(`./${chunk}`)})`).join(',')}}`
  }
  let requested: ReadonlySet<string> | undefined
  // A provided id is bundled into the chunk of the file that re-exports it; every other request keeps its rule.
  const providedIds = new Set(provided?.map(module => module.id))
  const isRequested = (specifier: string): boolean =>
    !providedIds.has(specifier) && coversRequest(requested ??= clientExternals(manifest), specifier)
  const isolation = clientInputIsolation(id)
  const assets = packageAssets(manifest, packageDir)
  const styles = new Map<string, CompiledClientStyle>()
  const packageRequire = createRequire(resolvePath(packageDir, 'package.json'))
  const resolveStylesheet = (source: string, importer: string | undefined): string => isBareSpecifier(source)
    ? packageRequire.resolve(source)
    : importer === undefined ? source : sourceAssetPath(source, importer)
  const styleMarker = `/*__dshChunkStyles_${randomBytes(16).toString('hex')}__*/`
  /**
   * Compile one physical stylesheet with its package-asset `url()` rewrite and register it as a watch dependency,
   * which its virtual module id otherwise hides from Rolldown's watch graph.
   */
  const compileStylesheet = async (context: AssetContext, fileId: string, cssModules: boolean): Promise<{
    readonly code: string
    readonly exports: CSSModuleExports | void
    readonly references: ReadonlyMap<string, string>
  }> => {
    context.addWatchFile(fileId)
    const source = await readFile(fileId)
    const stylesheetAssets = assets.urlRewrite(context, fileId)
    const { code, exports } = transform({
      filename: fileId,
      code: stylesheetAssets.prepare(source),
      ...cssModules ? { cssModules: { pattern: '[hash]_[local]' } } : {},
      minify: true,
      ...stylesheetAssets.options,
    })
    return { code: code.toString(), exports, references: stylesheetAssets.references }
  }
  const providedExternal = providedExternalPlugin(id, provided, packageDir)
  // Each provided file is one more entry, so its chunk value is what that file exports.
  const entries: Record<string, string> = { client: entry }
  if (provided !== undefined) {
    for (const { chunk, input } of provided) entries[basename(chunk, '.js').replace(/^client\./u, '')] = input
  }
  return {
    name: `${id}/client`,
    entry: entries,
    // SDKWork siblings resolve to their pinned sources (see
    // {@link sdkworkSourceIndex}); package-local configs may layer their own
    // aliases over these.
    alias: { ...SDKWORK_SOURCE_ALIASES },
    // Sibling SDKWork sources import bare specifiers (`@sdkwork/*` subpaths,
    // unscoped members, npm packages their apps declare). Sibling packages and
    // their `dist/` outputs are absent on the release runner, so sibling
    // imports resolve to pinned source through {@link sdkworkSiblingResolver}
    // while third-party packages search this package's own install and the
    // repository install before the pnpm virtual-store link directory. The root
    // workspace config carries the same setting, but the inputOptions merge is
    // not dependable for package-local configs, so the browser bundle sets it
    // itself; the store entry derives from `process.cwd()` (the tsdown
    // invocation directory) because the config loader rewrites `import.meta.url`.
    inputOptions: {
      resolve: {
        modules: sdkworkResolveModules(packageDir),
        conditionNames: [
          (process.env.NODE_ENV ?? 'production') === 'development' ? 'development' : 'production',
          'browser', 'import', 'module', 'default',
        ],
      },
    },
    // Browser bundle lands beside the Node artifacts. clean must stay off:
    // cleaning this invocation would wipe the independently emitted Node entry.
    outDir: 'lib',
    format: 'cjs',
    platform: 'browser',
    // Types ship from lib/types (tsc); dts here would wrap the banner/footer into .d.cts and break parsing.
    dts: false,
    // Plugin code is fetched outside Vite's module graph, so its own bundle
    // must carry the TS/TSX mapping consumed by browser profiling tools.
    sourcemap: true,
    // Compress the browser bundle's text while identifier names stay readable
    // and the source map still resolves through the published `src`. The
    // compressor stays off: the browser worker image lowers `yield*` only as a
    // whole statement, and a compressor that folds statements into expressions
    // hides it.
    minify: { compress: false, mangle: false },
    clean: false,
    deps: {
      neverBundle: isRequested,
      // Anything NOT requested from the loader module table must inline
      // (wire/type layers, clsx — every non-shared dep). A require() the
      // table cannot answer is a guaranteed runtime throw, so the rule is the
      // package's own request list: requested specifiers stay imports,
      // everything else is bundled.
      alwaysBundle: (specifier: string) => !isRequested(specifier),
    },
    // Browser bundles inline node-idiom deps (zustand/immer read
    // process.env.NODE_ENV; zustand's esm build also probes
    // import.meta.env.MODE, which a CJS output cannot carry — rolldown flags
    // EMPTY_IMPORT_META). vite defined both on the seed path; tsdown inlining
    // needs the substitutions here or the factory throws ReferenceError at
    // boot / the build gate reds. Both keys honor the build's NODE_ENV so a
    // dev build keeps the dev-branch semantics; artifacts default to production.
    // The bare `import.meta.env` key is required alongside the precise MODE
    // key: zustand probes `import.meta.env ? import.meta.env.MODE : ...`, and
    // the truthiness probe would otherwise survive as an empty import.meta.
    define: {
      ...clientBuildEnvironmentDefines(process.env),
      'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
      'import.meta.env.MODE': JSON.stringify(process.env.NODE_ENV ?? 'production'),
      'import.meta.env': JSON.stringify({ MODE: process.env.NODE_ENV ?? 'production' }),
    },
    plugins: [sdkworkSiblingResolver(id), {
      // Bundle purity gate (build-time mirror of the module-edge rules): the
      // baseline and package-specific requests stay external, inline-safe wire layers
      // inline, and every other @deepseek-ai value import is a build error — a
      // cross-plugin value import either inlines a duplicate runtime instance
      // or requires a specifier the module table cannot answer for this package.
      // Cross-plugin collaboration goes through cordis services instead.
      name: 'dsh-client-bundle-purity',
      resolveId(source: string) {
        if (!source.startsWith('@deepseek-ai/')) return null
        if (isRequested(source)) return null // requested module-table row: external wins
        if (VENDORED_LIBRARY.test(source)) return null // vendored library: inline, no shared identity
        if (INLINE_SAFE.test(source) || GENERATED_REMOTE.test(source)) return null // wire contribution: inline is the point
        throw new Error(
          `client bundle purity: "${source}" is not in the default client externals or ${id}'s dsh.client.external, an inline-safe wire layer, or a generated /remote contribution — `
          + 'cross-plugin value imports are forbidden; declare a non-default module request or collaborate through cordis services '
          + '(type-only imports are erased and never reach this gate)',
        )
      },
    }, providedExternal.plugin, tscSourceMapPlugin(), asyncChunkRequirePlugin(entryFileName, provided), isolation.plugin, {
      name: 'dsh-client-style-factory',
      renderChunk(code, chunk) {
        const marker = code.indexOf(styleMarker)
        if (marker < 0 || code.indexOf(styleMarker, marker + styleMarker.length) !== -1) {
          throw new Error(`tsdown: ${id}: missing or repeated style factory marker in ${chunk.fileName}`)
        }
        const resources = new Map<string, CompiledClientStyle>()
        for (const moduleId of Object.keys(chunk.modules)) {
          const style = styles.get(moduleId)
          if (style !== undefined) resources.set(style.path, style)
        }
        const expression = [...resources.values()].map(style =>
          `${JSON.stringify(style.path)}: { text: (context) => ${style.expression} }`).join(',')
        const output = new Rolldown.RolldownMagicString(code)
        output.overwrite(marker, marker + styleMarker.length,
          (resources.size === 0 ? '' : `, meta: () => ({ stylesheets: {${expression}} })`)
          + (chunk.fileName === entryFileName ? providesField : ''))
        return output
      },
    }, {
      name: 'dsh-css-modules-inline',
      resolveId(source: string, importer: string | undefined) {
        if (!source.endsWith('.module.css')) return null
        const abs = resolveStylesheet(source, importer)
        return CSS_VIRTUAL_PREFIX + abs + CSS_VIRTUAL_SUFFIX
      },
      async load(virtualId: string) {
        if (!virtualId.startsWith(CSS_VIRTUAL_PREFIX)) return null
        const fileId = virtualId.slice(CSS_VIRTUAL_PREFIX.length, -CSS_VIRTUAL_SUFFIX.length)
        const compiled = await compileStylesheet(this, fileId, true)
        const classMap: Record<string, string> = {}
        const exportEntries = Object.entries(compiled.exports ?? {})
          .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        for (const [local, exp] of exportEntries) classMap[local] = exp.name
        styles.set(virtualId, compiledClientStyle(id, packageDir, fileId,
          stylesheetSource(compiled.code, compiled.references, 'context.asset')))
        return { code: `export default ${JSON.stringify(classMap)};`, moduleSideEffects: 'no-treeshake' }
      },
    }, {
      name: 'dsh-css-text-inline',
      resolveId(source: string, importer: string | undefined) {
        // Rolldown may hand the specifier with or without its query preserved
        // (`x.css?inline` vs `x.css` + query on the resolved id); match the
        // stylesheet by the bare specifier and the inline marker separately.
        const bare = source.replace(/\?.*$/, '')
        if (!bare.endsWith('.css') || !source.includes(INLINE_CSS_QUERY)) return null
        const stylesheet = bare
        const abs = importer !== undefined ? sourceAssetPath(stylesheet, importer) : stylesheet
        return INLINE_CSS_VIRTUAL_PREFIX + abs + CSS_VIRTUAL_SUFFIX
      },
      async load(virtualId: string) {
        if (!virtualId.startsWith(INLINE_CSS_VIRTUAL_PREFIX)) return null
        // Rolldown preserves the original import's query on the resolved
        // virtual id (`…mjs?inline`); strip it before unwrapping the suffix.
        const fileId = virtualId.slice(INLINE_CSS_VIRTUAL_PREFIX.length).replace(/\.mjs(?:\?.*)?$/, '')
        this.addWatchFile(fileId)
        const source = await readFile(fileId)
        const stylesheetAssets = assets.urlRewrite(this, fileId)
        const { code } = transform({
          filename: fileId,
          code: source,
          minify: true,
          ...stylesheetAssets.options,
        })
        return `export default ${stylesheetSource(code.toString(), stylesheetAssets.references)};`
      },
    }, {
      name: 'dsh-css-global-inline',
      resolveId(source: string, importer: string | undefined) {
        if (!source.endsWith('.css') || source.endsWith('.module.css') || importer === undefined) return null
        const abs = sourceAssetPath(source, importer)
        if (!isInImporterPackageSources(abs, importer) && !isFromNodeModules(abs)) return null
        // A sibling checkout may reference a build-product stylesheet that the
        // pinned source tree does not ship; leave it to rolldown's own
        // resolution instead of failing the whole client pass here.
        if (!existsSync(abs)) return null
        return GLOBAL_CSS_VIRTUAL_PREFIX + abs + CSS_VIRTUAL_SUFFIX
      },
      async load(virtualId: string) {
        if (!virtualId.startsWith(GLOBAL_CSS_VIRTUAL_PREFIX)) return null
        // Newer rolldown strips `?inline` before resolveId and re-appends the
        // query onto the resolved virtual id. When present, the importer wants
        // the compiled CSS as a default-exported string (like the inline arm),
        // not a style-injecting side-effect module.
        const inlineWanted = virtualId.endsWith(INLINE_CSS_QUERY)
        const unwrapped = inlineWanted
          ? virtualId.slice(GLOBAL_CSS_VIRTUAL_PREFIX.length, -INLINE_CSS_QUERY.length)
          : virtualId.slice(GLOBAL_CSS_VIRTUAL_PREFIX.length)
        const fileId = unwrapped.replace(/\.mjs$/, '')
        this.addWatchFile(fileId)
        const raw = await readFile(fileId)
        const source = raw.toString('utf8')
        // Upstream rewrites referenceable asset URLs for the published bundle; the
        // fork routes Tailwind source sheets through the compiler first, because
        // their bare @import/@plugin directives are unresolvable in the renderer.
        const stylesheetAssets = assets.urlRewrite(this, fileId)
        const compiled = TAILWIND_SOURCE_SHEET.test(source)
          ? await compileTailwindSourceSheet(fileId, id => this.addWatchFile(id))
          : transform({ filename: fileId, code: raw, minify: true, ...stylesheetAssets.options }).code.toString()
        const code = stylesheetSource(compiled, stylesheetAssets.references)
        // `stylesheetSource` already yields a JavaScript expression (a JSON string
        // literal, or a concatenation carrying the package-asset resolver calls),
        // so the inline default export interpolates it as-is. Re-encoding it would
        // ship the quotes as stylesheet text: `tag.textContent` then holds a quoted
        // literal, the browser parses zero rules, and every `--dsw-*` token the
        // sheet defines disappears (a light palette over the boot dark canvas).
        if (inlineWanted) return `export default ${code};`
        return styleInjectionModule(id, fileId, code)
      },
    }, assets.plugin, clientExternalGate(id, isRequested)],
    outputOptions: {
      entryFileNames: provided === undefined
        ? entryFileName
        : chunk => chunk.name === 'client' ? entryFileName : chunkFile(String(chunk.name)),
      // Inside the providing package a provided id renders as the chunk of the file that re-exports it, so every
      // other import of that module in the package requires that one chunk instead of bundling another copy.
      ...provided === undefined ? {} : {
        paths: (specifier: string) => {
          const module = provided.find(({ id: provide }) => provide === specifier)
          return module === undefined ? specifier : `./${module.chunk}`
        },
      },
      // The imported source basename becomes the published chunk name; package
      // files lists and artifact tests pin every intentional chunk.
      chunkFileNames: chunkFile('[name]'),
      // FORK DIVERGENCE: single-file artifact: each graph row serves exactly one
      // script and the module table answers only package-name specifiers, so a
      // code-split dynamic chunk (`require("./x-<hash>.cjs")`) has no loader
      // path. Dynamic imports inline here; laziness stays at materialization,
      // not download. A package that `provide`s several modules is the one shape
      // that cannot be one file: rolldown rejects multiple inputs with splitting
      // off, so those builds keep upstream's per-module chunks (`paths` below
      // rewrites each internal import to its chunk).
      ...provided !== undefined && provided.length > 1 ? {} : { codeSplitting: false },
      sourcemapExcludeSources: false,
      // The map is served from /plugins/<scoped-package>/client.js.map. The
      // browser resolves its local sources back into URLs that mirror the
      // /packages/<group>/<package>/src directories; sourcesContent keeps them usable
      // without exposing that tree as an HTTP route.
      sourcemapPathTransform(source, mapPath) {
        isolation.sourcePath(source, mapPath)
        return browserSourcePath(source, mapPath)
      },
      banner: (chunk) => {
        const isPackageEntry = chunk.fileName === entryFileName
        // A chunk requires the chunk of every provided id its modules import; the entry reaches all of them through
        // its `provides` functions.
        const required = new Set(localImports(chunk))
        if (provided !== undefined) {
          for (const { chunk: file, id: provide } of provided) {
            if (file === chunk.fileName) continue
            const imports = chunk.moduleIds.some(module => providedExternal.imported.get(module)?.has(provide) === true)
            if (imports || isPackageEntry) required.add(file)
          }
        }
        const deps = [...required].map(file => `./${file}`)
        return `window.__ModuleLoader__.load({ id: ${JSON.stringify(id)}, ${isPackageEntry ? '' : `chunk: ${JSON.stringify(chunk.fileName)}, `}`
          + `${deps.length === 0 ? '' : `deps: ${JSON.stringify(deps)}, `}factory: (require) => {`
      },
      postBanner: (chunk) => {
        const prefix = clientBanner?.(chunk.fileName)
        return prefix === undefined ? '' : `${prefix}\n`
      },
      footer: `return module.exports; }${styleMarker} });`,
      intro: 'var module = { exports: {} }; var exports = module.exports;',
    },
  }
}

/** Check browser bundle inputs before their original package identity is folded into an artifact. */
function clientInputIsolation(id: string): {
  plugin: TsdownPlugin
  sourcePath: (source: string, mapPath: string) => string
} {
  const experimental = isExperimentalPackageName(id)
  const inputs = new BundleInputIsolation(REPOSITORY_ROOT, `client bundle isolation (${id})`)
  return {
    plugin: {
      name: 'dsh-client-input-isolation',
      buildStart() { inputs.reset() },
      generateBundle(_options, bundle) {
        if (experimental) return
        for (const output of Object.values(bundle)) {
          if (output.type === 'chunk') {
            for (const module of Object.keys(output.modules)) {
              inputs.assertInput(clientInputFile(module))
              const info = this.getModuleInfo(module)
              if (info === null) {
                // Rolldown's runtime helper is compiler-generated and has no source module record.
                if (module === '\0rolldown/runtime.js') continue
                throw new Error(`client bundle isolation (${id}): module ${module} has no bundler module record`)
              }
              for (const dependency of [...info.importedIds, ...info.dynamicallyImportedIds]) {
                inputs.assertInput(clientInputFile(dependency))
              }
            }
            for (const external of [...output.imports, ...output.dynamicImports]) {
              if (!(external in bundle)) inputs.assertInput(external)
            }
          } else {
            for (const original of output.originalFileNames) inputs.assertInput(original)
          }
        }
      },
    },
    sourcePath(source, mapPath) {
      if (!experimental) {
        const decoded = clientInputFile(source)
        const file = physicalBundleInput(decoded) ?? resolvePath(dirname(mapPath), decoded)
        inputs.assertSourceMapInput(file)
      }
      return source
    },
  }
}

/**
 * CSS loader ids append a JavaScript suffix to the physical stylesheet path.
 * Fork-owned SDKWork clients name their virtual style modules the same way —
 * `\0dsh-<slug>-tailwind:`, `\0dsh-<slug>-css:` and `\0dsh-<slug>-pdf-worker:`
 * prefix the physical file, and the `.mjs` suffix keeps the id out of tsdown's
 * css guard — so that suffix must come off here as well. Left on, the isolation
 * check probes for a `<sheet>.css.mjs` that never exists on disk and rejects the
 * bundle. The `-browser-builtin:` family is deliberately not matched: its
 * payload is a Node builtin name, not a filesystem path.
 */
const SDKWORK_VIRTUAL_INPUT = /^\u0000dsh-[a-z0-9-]+-(?:tailwind|css|pdf-worker):(.*)\.mjs(?:\?.*)?$/

/**
 * Recover the physical stylesheet from a virtual CSS loader id.
 *
 * The import's own query survives onto the resolved id: an `x.css?inline` import
 * that resolves to `<prefix><abs>.mjs` comes back as `<prefix><abs>.mjs?inline`
 * (rolldown strips the query before `resolveId` and re-appends it afterwards).
 * The query must come off *before* the `.mjs` suffix, because slicing four
 * characters off `…base.css.mjs?inline` leaves `…base.css.mjs?in` and the
 * isolation check then probes for a path that never exists on disk.
 * @param id - bundler module id, possibly a virtual CSS loader id.
 * @returns the physical file path, or the id unchanged when it wraps none.
 */
function clientInputFile(id: string): string {
  const prefix = [CSS_VIRTUAL_PREFIX, GLOBAL_CSS_VIRTUAL_PREFIX, INLINE_CSS_VIRTUAL_PREFIX]
    .find(prefix => id.startsWith(prefix))
  if (prefix === undefined) return SDKWORK_VIRTUAL_INPUT.exec(id)?.[1] ?? id
  const path = id.slice(prefix.length).replace(/\?.*$/, '')
  return path.slice(0, -CSS_VIRTUAL_SUFFIX.length)
}

/** Chain tsc's emitted maps into any Client bundle that consumes `lib/types`. */
function tscSourceMapPlugin() {
  return {
    name: 'dsh-tsc-sourcemap',
    async load(id: string) {
      if (!id.includes(TYPES_MARKER) || !id.endsWith('.js') || !existsSync(`${id}.map`)) return null
      const code = await readFile(id, 'utf8')
      const mapPath = `${id}.map`
      const map = JSON.parse(await readFile(mapPath, 'utf8')) as {
        sourceRoot?: unknown
        sources?: unknown
        sourcesContent?: unknown
        [key: string]: unknown
      }
      if (!Array.isArray(map.sources) || map.sources.some(source => typeof source !== 'string')) {
        throw new Error(`client sourcemap: ${mapPath} has invalid sources`)
      }
      const sources = map.sources as string[]
      if (
        !Array.isArray(map.sourcesContent)
        || map.sourcesContent.length !== sources.length
        || map.sourcesContent.some(source => typeof source !== 'string')
      ) {
        const sourceRoot = typeof map.sourceRoot === 'string' ? map.sourceRoot : ''
        map.sourcesContent = await Promise.all(sources.map(async source =>
          await readFile(resolvePath(dirname(mapPath), sourceRoot, source), 'utf8')))
      }
      return { code: code.replace(SOURCEMAP_COMMENT, ''), map }
    },
  }
}

/** Path segment separating a package's tsc output from the sources it was emitted from. */
const TYPES_ROOT = `${sep}lib${sep}types`
const TYPES_MARKER = `${TYPES_ROOT}${sep}`

/** Plugin name carrying contract 1, and the marker that identifies a statically linked config. */
const STATIC_LINKED_PLUGIN = 'dsh-static-linked-external'

/** Path segment a package's sources hang under, and the root emitted assets mirror. */
const SOURCE_MARKER = `${sep}src${sep}`

/** Trailing sourcemap reference tsc appends to every emitted module. */
const SOURCEMAP_COMMENT = /\n\/\/# sourceMappingURL=.*\s*$/

/** Map an emitted client entry path back to its `src/` tree directory. */
function sourceImporterDir(importer: string): string {
  const importerDir = dirname(importer).replaceAll('/', sep)
  const boundary = importerDir.indexOf(TYPES_ROOT)
  if (boundary < 0) return importerDir
  const afterTypes = importerDir.slice(boundary + TYPES_ROOT.length).replace(/^[/\\]/, '')
  return resolvePath(importerDir.slice(0, boundary), 'src', afterTypes)
}

/** Root `src/` directory for the package that owns `importer`. */
function packageSourceRootFromImporter(importer: string): string | undefined {
  const importerDir = dirname(importer).replaceAll('/', sep)
  const typesBoundary = importerDir.indexOf(TYPES_ROOT)
  if (typesBoundary >= 0) return resolvePath(importerDir.slice(0, typesBoundary), 'src')
  const sourceBoundary = importerDir.indexOf(SOURCE_MARKER)
  if (sourceBoundary >= 0) return importerDir.slice(0, sourceBoundary + SOURCE_MARKER.length - 1)
  // The importer may sit directly in the package's src root (`src/index.ts`),
  // whose directory carries no trailing separator to match SOURCE_MARKER.
  if (importerDir.endsWith(SOURCE_MARKER.slice(0, -1))) return importerDir
  return undefined
}

/** Resolve an emitted JS asset import against its source-tree counterpart. */
export function sourceAssetPath(source: string, importer: string): string {
  if (!source.startsWith('.') && !isAbsolute(source)) return createRequire(importer).resolve(source)
  const fromSourceTree = resolvePath(sourceImporterDir(importer), source)
  if (existsSync(fromSourceTree)) return fromSourceTree
  const fromEmitted = resolvePath(dirname(importer), source)
  if (existsSync(fromEmitted)) return fromEmitted
  return fromSourceTree
}
