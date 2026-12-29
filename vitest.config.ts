import tsconfigPaths from 'vite-tsconfig-paths'
import { spawnSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readConfigFile, sys } from 'typescript'
import { resolvePwshPath } from './packages/shell/pwsh-local/src/resolve.ts'
import { defineConfig } from 'vitest/config'
import { standardDecoratorPlugin, vitestExecArgv } from './vitest.shared.ts'
import { sourceRemotePlugin } from './scripts/vitest-source-remote.ts'
import { ciResultsReporters } from './scripts/ci-results/vitest-reporter.ts'
import { COVERAGE_EXEMPT_ENV, coverageExemptHeavySuites } from './scripts/coverage-exempt.ts'
import { COVERAGE_PARTITION_MODE_ENV, COVERAGE_TEST_TIMEOUT_ENV, coverageTestTimeoutOptions } from './scripts/coverage-partitions.ts'
import { LOCAL_TEST_PARALLELISM_CAP, defaultParallelism } from './scripts/parallelism.ts'

const coverageThresholds = { perFile: true, statements: 100, branches: 100, functions: 100, lines: 100 }

// Prints exact `path:line:col` records for every uncovered statement, branch
// path, and function when a file misses the per-file 100% gate — the built-in
// threshold ERRORs name only the file. Absolute path because istanbul-reports
// require()s custom reporters (which is also why the reporter is CJS).
const uncoveredLocationsReporter: [string, object] = [
  fileURLToPath(new URL('./scripts/coverage-uncovered-locations.cjs', import.meta.url)),
  { thresholds: coverageThresholds },
]

// @sdkwork/* path-alias table derived from tsconfig.base.json — the second
// stage of the sibling-bare-import fallback plugin below (NOT a static
// resolve.alias: a static alias would also intercept in-repo importers and
// outrun package `exports`, breaking exports remaps like
// @sdkwork/appstore-pc-runtime/session → src/sessionStore.ts). Single source
// of truth with the compile-time map, no drift; tsconfig.base.json is JSONC,
// so parse it with the TypeScript reader. The @deepseek-ai/* rows are left
// alone: they point at repo-local vendor/native sources that already resolve
// through node_modules, and aliasing them to src would flip currently-green
// suites off their lib faces.
const tsconfigBase = readConfigFile(
  fileURLToPath(new URL('./tsconfig.base.json', import.meta.url)),
  sys.readFile,
).config as { compilerOptions?: { paths?: Record<string, string[]> } }
const toPosixPath = (path: string): string => path.replace(/\\/g, '/')
const pathAliasTarget = (target: string): string =>
  toPosixPath(fileURLToPath(new URL(`./${target}`, import.meta.url)))
type PathAlias = { find: RegExp; replacement: string }
const sdkworkExactAliases: PathAlias[] = []
const sdkworkPatternAliases: PathAlias[] = []
// The static resolve.alias face: exact names plus ui-pc-react subpaths only.
// Every other tsconfig pattern MUST stay plugin-only — a static pattern alias
// rewrites a sibling's exports remap (e.g. @sdkwork/appstore-pc-runtime/session
// → src/sessionStore.ts) to the blind src/<subpath> target, which vite's alias
// resolution reports as resolved even though the file does not exist, so the
// poisoned id outruns the sibling-bare-import fallback below.
const optimizerPatternAliases: PathAlias[] = []
for (const [name, targets] of Object.entries(tsconfigBase.compilerOptions?.paths ?? {})) {
  if (!name.startsWith('@sdkwork/')) continue
  const target = targets[0]
  if (target === undefined) continue
  if (name.endsWith('/*')) {
    if (!target.endsWith('/*')) continue
    sdkworkPatternAliases.push({
      find: new RegExp(`^${name.slice(0, -2)}/(.*)$`),
      replacement: `${pathAliasTarget(target.slice(0, -1))}$1`,
    })
    continue
  }
  // Exact names double as a static resolve.alias: the deps optimizer resolves
  // optional-peer-dep virtual modules through resolve.alias but never reaches
  // post resolveId hooks, and the paths target (src/index.ts) always exists.
  sdkworkExactAliases.push({ find: new RegExp(`^${name}$`), replacement: pathAliasTarget(target) })
}
// Subpaths the deps optimizer also meets through optional-peer-dep virtual
// modules (promotion/membership pc packages import @sdkwork/ui-pc-react/theme
// and components/ui/* as optional peers). ui-pc-react's own exports map points
// at an unbuilt dist/, so the src tree — what the compile-time paths map and
// every in-repo consumer actually use — is the only resolvable face; a static
// pattern alias lets the optimizer's resolver reach it (its targets are
// directories with index.ts, which the resolver probes).
{
  const uiPcReactPattern = tsconfigBase.compilerOptions?.paths?.['@sdkwork/ui-pc-react/*']?.[0]
  if (uiPcReactPattern !== undefined && uiPcReactPattern.endsWith('/*')) {
    optimizerPatternAliases.push({
      find: /^@sdkwork\/ui-pc-react\/(.*)$/,
      replacement: `${pathAliasTarget(uiPcReactPattern.slice(0, -1))}$1`,
    })
  }
}

// The three vendored framework packages resolve their lib faces through
// pnpm's flat hoist (`node_modules/.pnpm/node_modules`) whenever a suite's
// dependency graph carries an npm cordis copy whose built lib predates the
// rc.12 runtime enums, giving Vitest a SECOND Cordis instance whose
// Service/Fiber classes and enums split from the vendored source every
// in-repo importer compiles.
// These three packages have no separate lib behavior (the lib face is a build
// of the same sources), so the specifiers pin to the vendored source for
// module-singleton identity; unlike the dsh-* rows this cannot be left to
// node resolution, because the hoist shadows it with a divergent copy.
const vendorFrameworkAliases: PathAlias[] = [
  '@deepseek-ai/cordis',
  '@deepseek-ai/cordis-plugin-loader',
  '@deepseek-ai/cosmokit',
  '@deepseek-ai/schemastery',
  // The session-persistence contract harness imports its error classes through
  // the package-relative source while the jsonl implementation imports them
  // through this specifier; resolving both to one module keeps
  // `toBeInstanceOf` meaningful across the contract's assertion sites.
  '@deepseek-ai/dsh-session-persistence',
]
  .flatMap((name) => {
    const target = tsconfigBase.compilerOptions?.paths?.[name]?.[0]
    if (target === undefined) return []
    const index = pathAliasTarget(`${target}/index.ts`)
    return existsSync(index) ? [{ find: new RegExp(`^${name}$`), replacement: index }] : []
  })

// Fallback resolver for bare imports issued from sibling checkouts. The
// sibling checkouts have no node_modules of their own, so any bare import
// from their sources (sibling-internal @sdkwork/* names and third-party
// clsx/react/i18next/...) fails the realpath walk-up — vite:import-analysis
// hard-fails the transform. Two-stage fallback, exports-aware first:
//   1. Resolve through pnpm's private hoist directory
//      (node_modules/.pnpm/node_modules), where every workspace dependency is
//      visible. This is REAL node resolution, so package `exports` remaps
//      (e.g. @sdkwork/appstore-pc-runtime/session → src/sessionStore.ts) and
//      third-party packages resolve correctly, and the realpath lands in the
//      same .pnpm instance in-repo importers use — singletons stay single.
//   2. Fall back to the tsconfig.base.json paths map for @sdkwork/* names the
//      hoist cannot resolve (@sdkwork/sdk-common is not hoisted;
//      @sdkwork/ui-pc-react has no require-condition export for "."), probing
//      extensionless candidates like TypeScript would.
// Runs post so it only answers resolutions the default pipeline already
// failed; in-repo importers never reach it, keeping their behavior unchanged.
const repoRoot = path.dirname(fileURLToPath(new URL('./package.json', import.meta.url)))
const hoistedWorkspaceRequire = createRequire(path.join(repoRoot, 'node_modules', '.pnpm', 'node_modules', 'noop.js'))
// Optional enhancements whose dynamic `import()` is wrapped in try/catch by the
// sibling source (knowledgebase DocumentExport's canvas fallback) but whose
// package the joined workspace never installs. Remap to the compatible base
// package so the transform resolves; the runtime branch is unreachable in tests.
const OPTIONAL_SIBLING_REMAPS: Record<string, string> = {
  'html2canvas-pro': 'html2canvas',
}
const existsSyncProbe = (candidate: string): string | null => {
  const isFile = (pathName: string): boolean => {
    try {
      return statSync(pathName).isFile()
    } catch {
      return false
    }
  }
  if (isFile(candidate)) return candidate
  for (const extension of ['.ts', '.tsx']) {
    if (isFile(candidate + extension)) return candidate + extension
  }
  const indexFile = path.join(candidate, 'index.ts')
  if (isFile(indexFile)) return indexFile
  return null
}
const siblingBareImportFallback = {
  name: 'sdkwork-sibling-bare-import-fallback',
  resolveId: {
    order: 'post' as const,
    handler(source: string, importer: string | undefined): string | null {
      if (importer === undefined || source.startsWith('.') || source.startsWith('\0') || source.startsWith('node:')) return null
      if (!path.relative(repoRoot, importer).startsWith('..')) return null
      // Strip vite's ?t= / ?v= query suffixes before the node resolution.
      const bare = source.replace(/[?#].*$/, '')
      const remapped = OPTIONAL_SIBLING_REMAPS[bare]
      try {
        const resolved = hoistedWorkspaceRequire.resolve(remapped ?? bare)
        const suffix = source.slice(bare.length)
        return suffix.length > 0 ? `${resolved}${suffix}` : resolved
      } catch {
        if (remapped === undefined) {
          // Fall through to the tsconfig paths map.
        } else {
          return null
        }
      }
      for (const alias of [...sdkworkPatternAliases, ...sdkworkExactAliases]) {
        if (!alias.find.test(bare)) continue
        const candidate = bare.replace(alias.find, alias.replacement)
        const probed = existsSyncProbe(candidate)
        if (probed !== null) return probed
      }
      return null
    },
  },
}

const windowsUnsupportedPackages = process.platform === 'win32'
  ? [
      // Bash-requiring suites (a real POSIX shell is unavailable on Windows).
      // The pwsh-requiring suites (pwsh-local, tool-pwsh) deliberately stay
      // INCLUDED: PowerShell ships with Windows, so they run natively here.
      // This explicit list (not a 'packages/shell/*' glob) keeps
      // packages/shell/shell — the Service Definition package — running on Windows.
      'packages/shell/bash-local',
      'packages/shell/bash-sandbox',
      'packages/shell/tool-bash',
      'packages/experimental/hook-protocol',
      'packages/experimental/hooks-claude-code',
      'packages/experimental/hooks-codex',
      'packages/terminal/terminal-bash',
      'packages/sandbox/sandbox-local',
      // Registers nothing on Windows, whose process confinement ignores additional writable directories.
      'packages/experimental/sandbox-policy-git',
      // OpenSSH multiplexing and Unix-socket helper streams require POSIX endpoints.
      'packages/ssh/*',
      // Execution host fixtures exercise POSIX SSH commands and process-group cleanup.
      'packages/experimental/exec-host',
      'packages/experimental/exec-host-local',
      'packages/experimental/exec-host-ssh-config',
      'packages/experimental/exec-host-ssh',
      // Composition tests start execution host daemons through the POSIX-tested execution host providers.
      'packages/experimental/exec-host-policy',
    ]
  : []

const windowsUnsupportedTests = process.platform === 'win32'
  ? [
      ...windowsUnsupportedPackages.map(path => path === 'packages/experimental/exec-host-ssh'
        ? `${path}/tests/**/!(windows-launch|runtime-platform|node-runtime).spec.ts`
        : `${path}/tests/**/*.spec.ts`),
      'packages/subprocess/subprocess/tests/**/*.spec.ts',
      'packages/subprocess/subprocess-local/tests/local.spec.ts',
      'packages/subprocess/subprocess-local/tests/process-inspector.spec.ts',
      'packages/subprocess/subprocess-local/tests/spawn.spec.ts',
      'packages/subprocess/subprocess-local/tests/terminal.spec.ts',
      // Oracle-diff suites: they compare the worker's POSIX path/url faces
      // against the host Node's own answers, which are win32 semantics on
      // Windows. The worker always speaks POSIX; the Linux lanes hold the diff.
      'packages/experimental/webworker-runtime/tests/node/path-diff.spec.ts',
      'packages/experimental/webworker-runtime/tests/node/shim-diff.spec.ts',
      // The subprocess ladder over the worker's child_process face: its kill
      // rung reaches the in-worker process table through `process.kill`,
      // which the ladder's win32 branch replaces with taskkill-by-real-pid —
      // undeliverable to a table pid. The worker host always reports 'linux',
      // so the Linux lanes hold the ladder.
      'packages/experimental/webworker-runtime/tests/node/child-process.spec.ts',
      // Remote file and search functions run with POSIX paths, modes, and permission failures; the remote
      // execution host daemons they target are POSIX-tested, and the Linux and macOS lanes hold these suites.
      'packages/fs/fs-exec-host/tests/exec-host.spec.ts',
      'packages/fs/tool-fs/tests/exec-host.spec.ts',
      'packages/fs/tool-fs-search/tests/exec-host.spec.ts',
    ]
  : []

// These suites compare against or assemble the Worker's fixed Linux platform.
// Host-native Windows and macOS behavior is not their oracle.
const nonLinuxWebWorkerTests = process.platform === 'linux'
  ? []
  : [
      'packages/experimental/webworker-runtime/tests/node/fs-watch-stream.spec.ts',
      'packages/experimental/webworker-runtime/tests/node/sandbox-stack.spec.ts',
    ]

const platformUnsupportedTests = [...windowsUnsupportedTests, ...nonLinuxWebWorkerTests]

const windowsUnsupportedCoveragePackages = process.platform === 'win32'
  ? [...windowsUnsupportedPackages, 'packages/subprocess/*']
  : []

// Sources whose remote execution-host branches only the POSIX-only remote suites (see windowsUnsupportedTests)
// reach; the Linux and macOS coverage lanes keep them at 100%.
const windowsUnsupportedCoverageFiles = process.platform === 'win32'
  ? [
      'packages/fs/fs-exec-host/src/index.ts',
      'packages/fs/tool-fs/src/{exec-host,sandbox}.ts',
      'packages/fs/tool-fs-search/src/{glob,grep,exec-host}.ts',
    ]
  : []

// Windows-only packages: their sources execute exclusively on win32 (koffi
// loads Win32 libraries), so the Linux coverage lane can never cover them.
// The Windows dev/CI lane exercises them through the probe/runner suites; the
// per-file 100% gate must not fail on their Linux-uncovered paths.
const windowsOnlyCoverageExclusions = process.platform !== 'win32'
  ? [
      'packages/sandbox/sandbox-windows-acl/src/**/*.ts',
      // The koffi-backed Win32 table (Toolhelp32/GetProcessTimes/taskkill)
      // executes only on win32; its decision logic is unit-pinned on every
      // host through the injected-internals suites.
      'packages/subprocess/subprocess-local/src/windows-inspector.ts',
    ]
  : []

// The confinement runner entry executes exclusively as a spawned child
// process (the sandbox seam's argv-prefix wrapper): its module-level main()
// would run the confinement in-process if imported, and vitest's v8 coverage
// never measures child processes. Its behavior is pinned end-to-end by
// tests/runner.spec.ts, which spawns the real entry through tsx.
const windowsRunnerCoverageExclusions = process.platform === 'win32'
  ? [
      'packages/sandbox/sandbox-windows-acl/src/runner.ts',
      // The session write lock's POSIX face (fs-ext flock plus inode
      // verification) executes only off-Windows: the Linux lanes hold its
      // per-file 100%, while the Windows branch is unit-pinned by
      // win32.spec's injected bindings and exercised natively by every
      // Windows suite through the real backend.
      'packages/session/session-persistence-jsonl/src/lease.ts',
      'packages/session/session-persistence-sqlite/src/lease.ts',
      // The macOS provider transport uses Unix sockets; POSIX lanes cover its real socket lifecycle.
      'packages/computer-use/cua-macos/src/shared-native.ts',
      // The GitHub CLI runner's suite stands in for `gh` with POSIX shell
      // scripts and skips on Windows: the Linux and macOS lanes hold its
      // per-file 100%, while the provider suite pins its callers everywhere.
      'packages/experimental/forge-github/src/gh.ts',
      // The GitLab CLI runner's suite does the same with a POSIX `glab` stand-in.
      'packages/experimental/forge-gitlab/src/glab.ts',
      // The panel's Git failure and environment cases stand in for `git` with
      // POSIX shell scripts and skip on Windows: the Linux and macOS lanes hold
      // its per-file 100%, while its real-Git cases run everywhere.
      'packages/experimental/client-ui-forge/src/git.ts',
    ]
  : []

// pwsh-local's run/start/lifecycle suites self-skip without a real pwsh
// (executor.spec.ts hasPwsh), leaving this file
// far below per-file 100% on pwsh-less hosts; the exemption keeps those hosts
// green while CI runners ship pwsh and still enforce the full bar. The probe
// runs the suites' own resolution (the dependency-free resolve.ts module),
// so the exemption is active exactly when the suites skip — a mismatched
// narrower probe could exempt the file on hosts whose suites actually run.
const pwshCoverageExclusions = spawnSync(resolvePwshPath(), ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '$true'], { encoding: 'utf8' }).status === 0
  ? []
  : [
      'packages/shell/pwsh-local/src/index.ts',
      'packages/shell/pwsh-sandbox/src/**/*.ts',
    ]

const testIncludes = [
  'packages/*/*/tests/**/*.spec.{ts,tsx}',
  // Vendor packages carry their own suites (conformance, goldens, decode
  // fixtures). They are deliberately outside the coverage gate: coverage
  // measures `packages/*/*/src`, so nothing here is instrumented or thresholded.
  'vendor/*/tests/**/*.spec.{ts,tsx}',
  'vendor/im/*/tests/**/*.spec.{ts,tsx}',
  'apps/*/tests/**/*.spec.{ts,tsx}',
  'scripts/**/*.spec.ts',
  'website/tests/**/*.spec.ts',
]

// The instrumented coverage gate sets this env; the exempt heavy suites then
// run beside it uninstrumented (membership contract in scripts/coverage-exempt.ts).
// A set-but-not-'1' value is a misconfiguration, not a silent no-op.
const coverageExemptRaw = process.env[COVERAGE_EXEMPT_ENV]
if (coverageExemptRaw !== undefined && coverageExemptRaw !== '' && coverageExemptRaw !== '1') {
  throw new Error(`vitest config: ${COVERAGE_EXEMPT_ENV} must be '1' or unset, got ${JSON.stringify(coverageExemptRaw)}.`)
}
const coverageExemptExcludes = coverageExemptRaw === '1'
  ? coverageExemptHeavySuites.map(suite => suite.exclude)
  : []

const coveragePartitionRaw = process.env[COVERAGE_PARTITION_MODE_ENV]
if (coveragePartitionRaw !== undefined && coveragePartitionRaw !== '' && coveragePartitionRaw !== '1') {
  throw new Error(`vitest config: ${COVERAGE_PARTITION_MODE_ENV} must be '1' or unset, got ${JSON.stringify(coveragePartitionRaw)}.`)
}
const coveragePartitionMode = coveragePartitionRaw === '1'

// Merging coverage replays recorded runs, whose cases the shards already reported.
const mergesReports = process.argv.some(arg => arg.startsWith('--merge-reports'))
const resultsScope = process.argv.some(arg => arg.startsWith('--coverage')) ? 'coverage' : 'unit'

// Lanes on shared hosts raise the per-test, hook, and expect.poll defaults
// together through DSH_COVERAGE_TEST_TIMEOUT_MS; it lands in each inline
// project below because CLI flags do not reach them (coverageTestTimeoutOptions
// owns the rule and its reach).
const laneTestBudget = coverageTestTimeoutOptions(process.env[COVERAGE_TEST_TIMEOUT_ENV])
// A case or suite may still opt out with retry: 0. Local runs expose the first failure.
const ciCaseRetry = process.env.CI === 'true'
  ? { runner: fileURLToPath(new URL('./scripts/ci-results/spec-runner.ts', import.meta.url)) }
  : {}
// Outside CI, forks follow the local worker budget; CI keeps Vitest's own default for its runner.
const localWorkerBudget = process.env.CI === 'true' ? {} : { maxWorkers: defaultParallelism(process.env, undefined, LOCAL_TEST_PARALLELISM_CAP) }

// These suites exercise process-global state, process APIs, or timing-sensitive process I/O
// that worker threads cannot isolate reliably under aggregate gate contention.
// Keep the narrow exception in forks while the rest of the inventory avoids per-file processes.
const processBoundTests = [
  'packages/session/session-persistence-jsonl/tests/jsonl.spec.ts',
  'packages/subagent/subagent-acp/tests/subagent-acp.spec.ts',
  'packages/subprocess/subprocess-local/tests/process-exit.spec.ts',
  'packages/subprocess/subprocess-local/tests/spawn.spec.ts',
  'packages/context/time-context/tests/time-context.spec.ts',
  'packages/llm/llm-pi-ai/tests/adapter.spec.ts',
  'packages/boot/app-boot/tests/app-boot.spec.ts',
  'packages/ptc-runtime/ptc-runtime-node/tests/imports.spec.ts',
]

// Claude Code's test-kit module names, served by the mods bridge's test support so the example mods' tests import them unchanged.
const claudeCodeTestingAliases = {
  'claude-code/testing': fileURLToPath(new URL('./packages/experimental/claude-code-mods/tests/support/claude-code-testing.ts', import.meta.url)),
  'claude-code': fileURLToPath(new URL('./packages/experimental/claude-code-mods/tests/support/claude-code.ts', import.meta.url)),
}
const claudeCodeTestingAliasList = Object.entries(claudeCodeTestingAliases).map(([find, replacement]) => ({ find, replacement }))

// These client entries statically import their generated `./remote` contribution, which exists
// only in built `lib/` output. On a clean checkout Vite resolves that import while transforming the
// entry, before `vi.mock` can answer it, so the jsdom assembly suites need a resolvable stand-in.
const liveshareRemoteBuild = fileURLToPath(new URL('./packages/experimental/liveshare/lib/typert.remote-client.js', import.meta.url))
const chatImportRemoteBuild = fileURLToPath(new URL('./packages/account/deepseek-chat-import/lib/typert.remote-client.js', import.meta.url))
const autoResumeRemoteBuild = fileURLToPath(new URL('./packages/experimental/session-auto-resume/lib/typert.remote-client.js', import.meta.url))
const hmrRemoteBuild = fileURLToPath(new URL('./packages/client/hmr/lib/typert.remote-client.js', import.meta.url))
const connectorsRemoteBuild = fileURLToPath(new URL('./packages/experimental/client-ui-connectors/lib/typert.remote-client.js', import.meta.url))
const sidechatRemoteBuild = fileURLToPath(new URL('./packages/experimental/client-ui-sidechat/lib/typert.remote-client.js', import.meta.url))
const execHostRemoteBuild = fileURLToPath(new URL('./packages/experimental/client-ui-exec-host/lib/typert.remote-client.js', import.meta.url))
const cuaRemoteBuild = fileURLToPath(new URL('./packages/computer-use/cua/lib/typert.remote-client.js', import.meta.url))
const appCastRemoteBuild = fileURLToPath(new URL('./packages/computer-use/app-cast/lib/typert.remote-client.js', import.meta.url))
const frameForwardingRemoteBuild = fileURLToPath(new URL('./packages/shared-texture/frame-forwarding/lib/typert.remote-client.js', import.meta.url))
const worktreeUiRemoteBuild = fileURLToPath(new URL('./packages/experimental/client-ui-worktree/lib/typert.remote-client.js', import.meta.url))
const generatedRemoteAliases = {
  ...existsSync(hmrRemoteBuild) ? {} : {
    '@deepseek-ai/dsh-client-hmr/remote': fileURLToPath(new URL('./packages/client/hmr/tests/generated-remote-stub.ts', import.meta.url)),
  },
  ...existsSync(liveshareRemoteBuild) ? {} : {
    '@deepseek-ai/dsh-experimental-liveshare/remote': fileURLToPath(new URL('./packages/experimental/liveshare/tests/generated-remote-stub.ts', import.meta.url)),
  },
  ...existsSync(chatImportRemoteBuild) ? {} : {
    '@deepseek-ai/dsh-deepseek-chat-import/remote': fileURLToPath(new URL('./packages/account/deepseek-chat-import/tests/generated-remote-stub.ts', import.meta.url)),
  },
  ...existsSync(connectorsRemoteBuild) ? {} : {
    '@deepseek-ai/dsh-client-ui-connectors/remote': fileURLToPath(new URL('./packages/experimental/client-ui-connectors/tests/generated-remote-stub.ts', import.meta.url)),
  },
  ...existsSync(sidechatRemoteBuild) ? {} : {
    '@deepseek-ai/dsh-client-ui-sidechat/remote': fileURLToPath(new URL('./packages/experimental/client-ui-sidechat/tests/generated-remote-stub.ts', import.meta.url)),
  },
  ...existsSync(execHostRemoteBuild) ? {} : {
    '@deepseek-ai/dsh-client-ui-exec-host/remote': fileURLToPath(new URL('./packages/experimental/client-ui-exec-host/tests/generated-remote-stub.ts', import.meta.url)),
  },
  ...existsSync(autoResumeRemoteBuild) ? {} : {
    '@deepseek-ai/dsh-session-auto-resume/remote': fileURLToPath(new URL('./packages/experimental/session-auto-resume/tests/generated-remote-stub.ts', import.meta.url)),
  },
  ...existsSync(cuaRemoteBuild) ? {} : {
    '@deepseek-ai/dsh-cua/remote': fileURLToPath(new URL('./packages/computer-use/cua/tests/generated-remote-stub.ts', import.meta.url)),
  },
  ...existsSync(appCastRemoteBuild) ? {} : {
    '@deepseek-ai/dsh-app-cast/remote': fileURLToPath(new URL('./packages/computer-use/app-cast/tests/generated-remote-stub.ts', import.meta.url)),
  },
  ...existsSync(frameForwardingRemoteBuild) ? {} : {
    '@deepseek-ai/dsh-frame-forwarding/remote': fileURLToPath(new URL('./packages/shared-texture/frame-forwarding/tests/generated-remote-stub.ts', import.meta.url)),
  },
  ...existsSync(worktreeUiRemoteBuild) ? {} : {
    '@deepseek-ai/dsh-client-ui-worktree/remote': fileURLToPath(new URL('./packages/experimental/client-ui-worktree/tests/generated-remote-stub.ts', import.meta.url)),
  },
}
const testingAliasList = [
  ...claudeCodeTestingAliasList,
  ...Object.entries(generatedRemoteAliases).map(([find, replacement]) => ({ find, replacement })),
]
const testPlugins = () => [
  pathsPlugin(),
  standardDecoratorPlugin(),
  sourceRemotePlugin(import.meta.dirname, '@deepseek-ai/dsh-device-hub'),
  sourceRemotePlugin(import.meta.dirname, '@deepseek-ai/dsh-client-remote-connection'),

]

export default defineConfig({
  resolve: { alias: [...vendorFrameworkAliases, ...optimizerPatternAliases, ...sdkworkExactAliases, ...testingAliasList] },
  plugins: [tsconfigPaths({
        projects: ['./tsconfig.base.json'],
        // Sibling-checkout importers must NOT go through the plugin: its
        // paths substitution of an @sdkwork/* subpath yields a nonexistent
        // extensionless target it still reports as resolved, poisoning the
        // resolution before the sibling-bare-import fallback below can run.
        // In-repo importers keep the plugin (dsh-* names must hit src/, not
        // built lib/, for module-singleton identity), which is exactly the
        // importerFilter gate; dropping `loose` lets the filter apply.
        importerFilter: (importer) => !path.relative(repoRoot, importer).startsWith('..'),
      }), standardDecoratorPlugin(), sourceRemotePlugin(import.meta.dirname, '@deepseek-ai/dsh-client-remote-connection'), siblingBareImportFallback],
  test: {
    ...localWorkerBudget,
    ...mergesReports ? {} : ciResultsReporters(resultsScope),
    setupFiles: [
      './scripts/test-proxy-environment.ts', './scripts/test-dom-environment.ts', './scripts/test-official-listing-guard.ts',
    ],
    // .tsx: client component specs (jsdom via per-file @vitest-environment pragma).
    include: testIncludes,
    exclude: platformUnsupportedTests,
    // One coverage invocation aggregates both projects. Every suite forks for
    // Node stability; process-bound suites stay separate for inventory control.
    projects: [
      {
        resolve: { alias: [...vendorFrameworkAliases, ...optimizerPatternAliases, ...sdkworkExactAliases, ...testingAliasList] },
        plugins: [tsconfigPaths({
        projects: ['./tsconfig.base.json'],
        // Sibling-checkout importers must NOT go through the plugin: its
        // paths substitution of an @sdkwork/* subpath yields a nonexistent
        // extensionless target it still reports as resolved, poisoning the
        // resolution before the sibling-bare-import fallback below can run.
        // In-repo importers keep the plugin (dsh-* names must hit src/, not
        // built lib/, for module-singleton identity), which is exactly the
        // importerFilter gate; dropping `loose` lets the filter apply.
        importerFilter: (importer) => !path.relative(repoRoot, importer).startsWith('..'),
      }), standardDecoratorPlugin(), sourceRemotePlugin(import.meta.dirname, '@deepseek-ai/dsh-client-remote-connection'), siblingBareImportFallback],
        test: {
          name: 'thread-safe',
          server: { deps: { external: [] } },
          execArgv: vitestExecArgv,
          // Node 24 has aborted in its CJS lexer (v8::ToLocalChecked Empty
          // MaybeLocal in cjs_lexer::Parse) from worker threads on macOS,
          // Linux, and Windows. Forked workers avoid that shared thread path.
          pool: 'forks',
          ...laneTestBudget,
          ...ciCaseRetry,
          setupFiles: [
            './scripts/test-proxy-environment.ts', './scripts/test-dom-environment.ts', './scripts/test-official-listing-guard.ts',
          ],
          include: testIncludes,
          exclude: [
            ...platformUnsupportedTests,
            ...processBoundTests,
            ...coverageExemptExcludes,
          ],
        },
      },
      {
        resolve: { alias: [...vendorFrameworkAliases, ...optimizerPatternAliases, ...sdkworkExactAliases, ...testingAliasList] },
        plugins: [tsconfigPaths({
        projects: ['./tsconfig.base.json'],
        // Sibling-checkout importers must NOT go through the plugin: its
        // paths substitution of an @sdkwork/* subpath yields a nonexistent
        // extensionless target it still reports as resolved, poisoning the
        // resolution before the sibling-bare-import fallback below can run.
        // In-repo importers keep the plugin (dsh-* names must hit src/, not
        // built lib/, for module-singleton identity), which is exactly the
        // importerFilter gate; dropping `loose` lets the filter apply.
        importerFilter: (importer) => !path.relative(repoRoot, importer).startsWith('..'),
      }), standardDecoratorPlugin(), sourceRemotePlugin(import.meta.dirname, '@deepseek-ai/dsh-client-remote-connection'), siblingBareImportFallback],
        test: {
          name: 'process-bound',
          server: { deps: { external: [] } },
          // Runner import tests require VM modules; the missing-flag test stays in thread-safe.
          execArgv: [...vitestExecArgv, '--experimental-vm-modules'],
          pool: 'forks',
          ...laneTestBudget,
          ...ciCaseRetry,
          setupFiles: [
            './scripts/test-proxy-environment.ts', './scripts/test-dom-environment.ts', './scripts/test-official-listing-guard.ts',
          ],
          include: processBoundTests,
          exclude: [
            ...platformUnsupportedTests,
            ...coverageExemptExcludes,
          ],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      // Coverage measures OUR runtime source. Types-only files carry no
      // executable code; vendor/ and application/config fixtures are out of scope.
      // .tsx: client components are gated like everything else (jsdom lane).
      include: ['packages/*/*/src/**/*.{ts,tsx}'],
      // Types-only files have no runtime coverage. Importing self-executing bins/workers would boot
      // them inside the unit process, so real subprocess/Worker tests cover their thin entry glue.
      exclude: [
        'packages/*/*/src/types.ts',
        'packages/*/*/src/bin.ts',
        'packages/*/*/src/worker.ts',
        // The built Node entry invokes the independently covered process bootstrap through fd 7.
        'packages/ptc-runtime/ptc-runtime-node/src/process-entry.ts',
        'packages/ptc-runtime/ptc-runtime-node/src/persistent-process-entry.ts',
        // Dynamic Host/Client composition is covered by its focused lifecycle
        // tests and assembled application checks rather than per-file coverage.
        'packages/self-modification/*/src/**/*.{ts,tsx}',
        // A killed executable lint-contract test can leave a non-product source probe behind.
        'packages/*/*/src/oxlint-contract-*.ts',
        // Client/web UI files whose remaining branches need a browser-grade
        // harness the jsdom lane doesn't cover yet. TODO(gui): cover and
        // remove as the client test lane matures.
        'packages/client/ui-trajectory/src/*',
        // Electron guest integration retains its unit specs; per-file coverage
        // is deferred until a native Electron harness covers guest behavior.
        'packages/client/ui-sidebar-browser/src/client/electron/**',
        // Trajectory's compact Markdown projection retains deferred branch coverage.
        'packages/client/ui-primitives/src/client/markdown/plain-text.ts',
        'packages/client/ui-user-questions/src/client/QuestionComposer.tsx',
        'packages/client/ui-primitives/src/client/Menu.tsx',
        'packages/client/ui-primitives/src/client/RiskConfirmation.tsx',
        'packages/client/ui-workspace/src/client/WorkspaceBrowser.tsx',
        'packages/client/ui-workspace/src/client/WorkspacePicker.tsx',
        'packages/client/ui-workspace/src/client/rows/WorkspaceBrowser.tsx',
        'packages/client/ui-renderer/src/client/*',
        // This isolated settings-scope lifecycle has complete unit coverage;
        // keep it out of the broader client-runtime GUI debt exemption.
        'packages/client/runtime/src/**/!(settings-scope).ts',
        // Session object internals retain the runtime GUI debt exemption; the
        // assistant-stream fold, pure inbox-display reconciler, Controller entry,
        // transport, Agent scope, and adapters stay gated.
        'packages/api/session-controller/src/client/sessions/!(assistant-stream|inbox-display).ts',
        'packages/api/session-controller/src/client/ordered-baseline.ts',
        'packages/api/session-controller/src/client/time-zone.ts',
        // Keep the browser conversation tree under its existing GUI debt
        // exemption while gating the newly stateful Host half and vocabulary.
        'packages/client/ui-conversation/src/client/*',
        // Chat presentation and assembly retain the same GUI debt exemption;
        // package wiring and the approval-detail adapter remain gated.
        'packages/client/ui-chat/src/client/chat/!(ApprovalCommand).{ts,tsx}',
        'packages/client/ui-chat/src/client/conversation-nodes/*',
        'packages/client/ui-chat/src/client/details/*',
        'packages/client/ui-chat/src/client/model/*',
        'packages/client/ui-chat/src/client/contract/snapshot.ts',
        'packages/client/ui-chat/src/client/historical-images.ts',
        'packages/client/ui-primitives/src/client/DisclosureRow.tsx',
        'packages/client/ui-tool/src/*',
        'packages/client/ui-slots/src/client/*',
        'packages/client/ui-layout/src/*',
        'packages/client/web/src/*',
        'packages/host/webserver/src/*',
        // The browser-worker runtime and its image packer: the executing
        // composition is a real dedicated Worker driven by the web browser lane
        // (apps/web/tests/preview-boot.e2e.ts), which unit-process V8 coverage
        // cannot observe. Unit specs cover the algorithmic cores; the assembled
        // evidence is that boot. TODO(webworker): revisit when a browser-grade
        // coverage lane exists.
        'packages/experimental/webworker-runtime/src/**',
        'packages/experimental/webworker-packer/src/*',
        // `@deepseek-ai/dsh-host-apiproxy` is fork-retained: upstream deleted the
        // package (the upstream ApiProxy removal) and
        // dropped these exemptions in the same commit, but the fork keeps it —
        // `ctx.apiProxy` has no other provider, and the fork's own
        // `sdkwork-api-gateway` carrier plus the Connection slot consume it. The
        // two entries below that upstream also granted are restored at the spot
        // they were removed from (`invariant.ts` no longer exists here).
        'packages/host/apiproxy/src/index.ts',
        'packages/host/apiproxy/src/api-proxy.ts',
        // The rest is this copy's own measured debt, not an inherited entry:
        // under `vitest run --coverage packages/host/apiproxy` these files fall
        // short of the per-file gate — api-proxy.ts 88.06% lines / 77.57%
        // branches, agent-lookup.ts 93.05 / 79.62, fetch/handler.ts 93.04 /
        // 82.92, fetch/client.ts 98.63% functions / 99.3% lines,
        // native-path-opener.ts 98.86 / 98.75, api/downloads.schema.ts 50 / 0%.
        // TODO(apiproxy): cover the carrier paths and remove them the way the
        // client lane is being drained; a blanket exemption is the fallback, not
        // the target.
        'packages/host/apiproxy/src/agent-lookup.ts',
        'packages/host/apiproxy/src/fetch/*.ts',
        'packages/host/apiproxy/src/native-path-opener.ts',
        'packages/host/apiproxy/src/api/downloads.schema.ts',
        // Inspector execution adapters run in a Node Worker, the Host native
        // inspector session, or a browser realm, outside attributable parent
        // Vitest coverage.
        'packages/experimental/inspector/src/client/**',
        // The Slot inspector binds live page DOM and browser layout geometry;
        // source specs pin the query and state branches and the tab-host Web
        // e2e owns the assembled browser interaction.
        'packages/experimental/client-ui-slot-inspector/src/client/**',
        'packages/experimental/inspector/src/host/bridge/**',
        'packages/experimental/inspector/src/host/cdp/**',
        'packages/experimental/inspector/src/worker/bridge/**',
        'packages/experimental/inspector/src/worker/cdp/**',
        'packages/experimental/inspector/src/worker/realms/**',
        'packages/experimental/inspector/src/worker/{entry,server}.ts',
        // Keep already-complete Inspector modules under the per-file gate and
        // enumerate the remaining direct-test debt instead of exempting src/**.
        // TODO(inspector): close these branch gaps and remove the entries.
        'packages/experimental/inspector/src/shared/bridge/{control-codec,rpc}.ts',
        'packages/experimental/inspector/src/shared/bridge/messages/observation.ts',
        'packages/experimental/inspector/src/shared/bridge/messages/query/codec.ts',
        'packages/experimental/inspector/src/shared/bridge/messages/runtime/{command-codec,console-frames,frames,value-codec}.ts',
        'packages/experimental/inspector/src/shared/bridge/messages/sources/{codec,frames}.ts',
        'packages/experimental/inspector/src/worker/inspection/{cordis-store,query-router,realm-store}.ts',
        // Web config-tree boot round: the new host-side web-transport halves
        // whose remaining branches need real-composition/process harnesses.
        // TODO(gui): cover and remove with the client test lane above.
        'packages/client/modules/src/index.ts',
        'packages/client/modules/src/protocol.ts',
        'packages/client/modules/src/client/index.ts',
        'packages/client/hmr/src/index.ts',
        'packages/client/connection/src/index.ts',
        'packages/client/connection/src/http-bridge.ts',
        // This assembly imports generated Host-for-Client code that exists
        // only in lib; the post-build built-bin smoke executes both entries.
        'packages/api/remotes/src/index.ts',
        'packages/api/remotes/src/client/index.ts',
        // The Team browser entry binds its source-covered mount lifecycle to
        // the generated Team Remote contribution, which likewise exists only in lib.
        'packages/client/ui-agent-team/src/client/index.ts',
        // The speech entry also imports generated Remote definitions; voice-input.e2e.ts
        // exercises the built entry, while source tests cover mountVoiceInput.
        'packages/experimental/client-ui-voice-input/src/client/index.ts',
        // The read-aloud entry imports generated Remote definitions as well; read-aloud.e2e.ts
        // exercises the built entry, while source tests cover mountReadAloud.
        'packages/experimental/client-ui-read-aloud/src/client/index.ts',
        // The permission entry binds generated Remote code; cua-permissions.e2e.ts covers
        // its built entry, while source tests exercise mountCuaPermissions and its UI.
        'packages/computer-use/cua/src/client/index.ts',
        // The mods band entry imports the bridge's generated Remote contribution, which exists only in lib;
        // the Web snapshot exercises the built entry, while source tests cover mountModsBand.
        'packages/experimental/client-ui-claude-code-mods/src/client/index.ts',
        // The access entry imports its generated Remote contribution, which exists only in lib;
        // the Web snapshot exercises the built entry, while source tests cover mountAccess.
        'packages/api/remote-access/src/client/index.ts',
        // The forge panel entry imports its generated Remote contribution, which exists only in lib;
        // forge-panel.e2e.ts exercises the built entry, while source tests cover mountForgePanel.
        'packages/experimental/client-ui-forge/src/client/index.ts',
        // The worktree surfaces' entry imports its generated Remote contribution the same way;
        // worktree-opt-in.e2e.ts exercises the built entry, while source tests cover mountWorktreeUi.
        'packages/experimental/client-ui-worktree/src/client/index.ts',
        // The Office preview entry imports its generated Remote contribution, which exists only in lib;
        // the built Desktop Client loads it, while source tests cover mountOfficePreview.
        'packages/experimental/client-ui-office-frame-forwarding/src/client/index.ts',
        // The frame-forwarding entry imports its generated Remote contribution the same way; source tests cover mountFrameForwarding.
        'packages/shared-texture/frame-forwarding/src/client/index.ts',
        // The application casting entry imports its generated Remote contribution the same way; source tests cover mountAppCast.
        'packages/computer-use/app-cast/src/client/index.ts',
        // Slash/command/input round: per-file gaps deferred with the same
        // client-lane debt. TODO(gui): cover and remove with the lane above.
        'packages/client/ui-commands/src/index.ts',
        'packages/client/ui-skill/src/index.ts',
        'packages/client/ui-input-trigger/src/index.ts',
        'packages/client/ui-subagent/src/index.ts',
        'packages/client/ui-commands/src/client/popup.ts',
        'packages/client/ui-commands/src/client/directory.ts',
        'packages/client/ui-commands/src/client/service.ts',
        'packages/client/ui-commands/src/client/PopupSelectView.tsx',
        'packages/client/ui-model-selection/src/index.ts',
        'packages/client/ui-permission-presets/src/index.ts',
        'packages/client/ui-model-selection/src/client/ModelSelect.tsx',
        'packages/client/ui-model-selection/src/client/directory.ts',
        'packages/client/ui-model-selection/src/client/index.ts',
        'packages/client/ui-model-selection/src/client/service.ts',
        'packages/client/input-trigger/src/client/controller.ts',
        'packages/client/input-trigger/src/client/service.ts',
        'packages/client/input-trigger/src/core/menu.ts',
        'packages/client/input-trigger/src/core/detect.ts',
        'packages/client/ui-sidebar/src/client/index.ts',
        'packages/client/ui-skill/src/client/index.ts',
        'packages/client/ui-workspace/src/client/index.ts',
        'packages/test-support/client-runtime/src/translate.ts',
        'packages/client/ui-primitives/src/client/JsonTree.tsx',
        'packages/client/ui-settings-models/src/client/DeepSeekOnboardingDialog.tsx',
        'packages/client/ui-settings-models/src/client/welcome-store.ts',
        'packages/extensions/{cordis-client-runner,cordis-host-runner,tool-cordis,ui-cordis}/src/**/*.{ts,tsx}',
        // Typert correctness is checked by its uninstrumented suites,
        // including compiler fixtures and byte-for-byte catalog reproduction.
        'packages/typert/*/src/**/*.{ts,tsx}',
        // Experimental webworker-runtime is outside the coverage requirement
        // by decision: its correctness signal is its uninstrumented suite and
        // the packer's end-to-end image spec.
        'packages/experimental/webworker-runtime/src/**/*.ts',
        // Desktop carrier: the register→dispatch→dispose probe's async branches
        // need a real-composition harness; the carrier's own behavior is
        // covered by its dispatch spec. TODO(desktop): cover and remove with
        // the client test lane above.
        'packages/host/sdkwork-desktop-carrier/src/invariant.ts',
        // Command executor lifecycle branches need the same maturing lanes.
        // TODO(gui): cover and remove with the client test lane above.
        'packages/interaction/commands/src/index.ts',
        ...windowsUnsupportedCoveragePackages.map(path => `${path}/src/**/*.ts`),
        ...windowsUnsupportedCoverageFiles,
        ...windowsOnlyCoverageExclusions,
        ...windowsRunnerCoverageExclusions,
        ...pwshCoverageExclusions,
      ],
      // 100% or it doesn't merge (docs/testing.md: excessive tests are welcome).
      // Per-file so a well-covered big file can't subsidize a bare one.
      // Every v8 ignore comment must carry a reason — see the testing policy
      // (docs/testing.md).
      thresholds: coveragePartitionMode ? undefined : coverageThresholds,
      reporter: coveragePartitionMode
        ? []
        : process.env.CI
          ? ['text', uncoveredLocationsReporter]
          : ['text', 'html', uncoveredLocationsReporter],
    },
  },
})
