import {
  PRODUCT_HEADER_FILENAME,
  readInstallerLocales,
  renderInstallerProductHeader,
  renderInstallerStrings,
} from './installer-locales.mjs'
import { officePackageDirectories } from '../../../scripts/libreoffice-packages.mjs'
import { sharedTextureAddonNames, verifySharedTextureAddons } from './verify-shared-texture.mjs'
import { X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'

const APP_ROOT = fileURLToPath(new URL('..', import.meta.url))
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  resolveDesktopAppId,
  resolveDesktopInsecureTls,
  resolveMacOSNotarizationEnvironment,
  resolveMacOSSigningEnvironment,
} from './desktop-release-environment.mjs'
import { notarizeMacOSDiskImageArtifact } from './notarize-macos-disk-images.mjs'
import { verifyMacOSDiskImageSignature, verifyMacOSSignatureAfterSign } from './verify-macos-signature.mjs'
import {
  createWindowsTokenSigner,
  installWindowsNsisBootstrapSigner,
  resolveWindowsUpdatePublisher,
  scrubWindowsSigningEnvironment,
} from './windows-sign.mjs'
import {
  resolveDesktopAutoUpdateConfig,
  resolveDesktopUpdateChannel,
} from '@deepseek-ai/dsh-desktop-publisher/desktop-auto-update-environment.mjs'
import { resolveDesktopBuildCommit } from './desktop-build-commit.mjs'
import { resolveDesktopBuildVersion } from './desktop-build-version.mjs'
import { resolveDesktopPolicyEnvironment } from './desktop-policy-environment.mjs'
import { desktopArtifactOutput, desktopTargetBuildPaths, desktopTargetPlatform, resolveDesktopBuildTarget } from './desktop-build-paths.mjs'
import { installWindowsDirectoryInstaller } from './windows-directory-installer.mjs'
import { preserveWindowsRuntimeSignature, signWindowsCode } from './windows-runtime-signature.mjs'
import { prepareWindowsAsarUnpack, verifyWindowsAsarUnpack } from './windows-asar-unpack.mjs'
import { recordPackagingEvent } from './packaging-run.mjs'
import {
  verifyPackagedApplicationIdentity,
  writePackagedUpdaterCacheDir,
} from './desktop-application-identity.mjs'
import {
  DEFAULT_BRAND_KEY,
  brandManifestPath,
  releaseRepositoryFields,
  resolveBrand,
  validateBrandOemProfile,
} from './brand-manifest.mjs'
import {
  resolveMacOSAppUpdateFeed,
  verifyMacOSAppUpdateConfig,
  writeMacOSAppUpdateConfig,
} from './macos-app-update-config.mjs'

/**
 * Write the app-root `brands/` manifest that legacy packaged shells read.
 *
 * Packaged shells from 0.2.3-alpha.2 through 0.3.0-rc.6 resolved the welcome
 * footer manifest with `new URL('../../../brands/', import.meta.url)` from
 * `resources/app.asar/lib/main.js`, i.e. `<app root>/brands/<key>.json`. That
 * path exists in a checkout but not in an installed application, so those
 * builds crashed in the welcome window whenever it opened. Shipping the
 * selected manifest beside `resources/` keeps an old installation launchable
 * after an in-place install or downgrade; new shells read
 * `resources/brand.json` first and only use this file as a fallback.
 * @param {string} resourcesDir - Packaged `resources/` directory.
 * @param {string} brandManifest - Absolute path of the selected `brands/<key>.json`.
 * @param {string} brandKey - Selected brand key.
 * @returns {void}
 */
export function writeLegacyBrandManifest(resourcesDir, brandManifest, brandKey) {
  const directory = join(resourcesDir, '..', 'brands')
  mkdirSync(directory, { recursive: true })
  const manifest = readFileSync(brandManifest)
  // Old shells default to the `birdcoder` key regardless of the packaged brand.
  writeFileSync(join(directory, `${DEFAULT_BRAND_KEY}.json`), manifest)
  if (brandKey !== DEFAULT_BRAND_KEY) writeFileSync(join(directory, `${brandKey}.json`), manifest)
}

/**
 * Write the NSIS wrapper include that binds `INSTALLER_BUILD_DIR` to this run's
 * target directory, bridges the arch-specific unpacked-size define, and then
 * includes the repo-owned installer script.
 *
 * Two upstream-shaped assumptions break on non-x64 Windows targets, and both are
 * repaired here rather than by patching upstream-owned files (AGENTS.md forbids
 * patching them; a generated wrapper is fork-owned and survives every merge):
 *
 * 1. `installer.nsh` declares `!define /ifndef INSTALLER_BUILD_DIR` with a
 *    `targets\win-x64` fallback that is only correct for the x64 Windows target.
 *    The wrapper lets the resolved per-target path win, so win-arm64 reads its
 *    own `installer-ui` directory. `__FILEDIR__` inside the repo script still
 *    resolves to this wrapper's directory, so `INSTALLER_SOURCE_DIR` continues
 *    to work.
 *
 * 2. `installer/path.nsh:160` (upstream-owned, never touched by this fork)
 *    reads `${APP_64_UNPACKED_SIZE}` unguarded inside a disk-space `IntOp`.
 *    electron-builder only defines the arch-suffixed variants it actually built
 *    — an arm64 build receives `APP_ARM64_UNPACKED_SIZE` and no
 *    `APP_64_UNPACKED_SIZE` at all. NSIS then emits `warning 6000: unknown
 *    variable/constant` and electron-builder passes `-WX`
 *    (`warningsAsErrors` defaults to true), so makensis aborts:
 *    `Error: warning treated as error`. Upstream is unaffected only because its
 *    own CI builds x64 alone; the fork's six-target matrix exposes it. The
 *    bridge aliases the built variant into the name the script reads, keeping
 *    the upstream disk-space preflight meaningful on every arch.
 *
 * @param {string} targetRoot - Absolute `.desktop-build/targets/<target>` directory.
 * @returns {string} Absolute path of the generated wrapper include.
 */
function writeWindowsInstallerInclude(targetRoot) {
  const directory = join(targetRoot, 'installer-ui')
  mkdirSync(directory, { recursive: true })
  const include = join(directory, 'installer-include.nsh')
  writeFileSync(include,
    `!define INSTALLER_BUILD_DIR "${join(targetRoot, 'installer-ui')}"\n`
    + '; Bridge the arch-suffixed unpacked size into the name path.nsh reads.\n'
    + '!ifndef APP_64_UNPACKED_SIZE\n'
    + '  !ifdef APP_ARM64_UNPACKED_SIZE\n'
    + '    !define APP_64_UNPACKED_SIZE ${APP_ARM64_UNPACKED_SIZE}\n'
    + '  !else\n'
    + '    !define APP_64_UNPACKED_SIZE 0\n'
    + '  !endif\n'
    + '!endif\n'
    + `!include "${fileURLToPath(new URL('./installer.nsh', import.meta.url))}"\n`)
  return include
}

/**
 * Create electron-builder configuration from one release environment.
 * @param {NodeJS.ProcessEnv} env - Packaging environment.
 * @param {NodeJS.Platform} hostPlatform - Build-host platform used when no explicit target is present.
 * @param {string} hostArch - Build-host architecture used when no explicit target is present.
 * @param {string | undefined} preparedRuntime - Optional isolated dsh runtime directory; omitted uses the target tree.
 * @param {string | undefined} preparedRuntimeVersion - Version the packaged runtime declares; omitted uses the product version.
 * @returns {object} electron-builder configuration.
 * FORK DIVERGENCE: the fork ships the BirdCoder brand (name, icons, artifact
 * spelling), packages six targets including unsigned macOS/Linux release lanes,
 * and publishes the updater metadata against the fork's GitHub repository.
 */
export function createElectronBuilderConfig(
  env = process.env,
  hostPlatform = process.platform,
  hostArch = process.arch,
  preparedRuntime = undefined,
  preparedRuntimeVersion = undefined,
) {
  // FORK DIVERGENCE: shipped BirdCoder brand icons, one per packaged platform,
  // generated from the canonical `apps/web/public/favicon.png` raster by
  // scripts/generate-icons.mjs; packaging fails loudly if a merge dropped one.
  const brandIcon = relativePath => {
    if (!existsSync(join(APP_ROOT, relativePath))) {
      throw new Error(`desktop icons: ${relativePath} is missing; run pnpm --dir apps/desktop run generate-icons`)
    }
    return relativePath
  }
  const icons = {
    mac: brandIcon('build/icon.icns'),
    win: brandIcon('build/icon.ico'),
    linux: brandIcon('build/icon.png'),
  }
  const windowIcon = brandIcon('build/icon.png')
  // FORK DIVERGENCE (AGENTS.md, "OEM brand manifest"): every identity two brands
  // must not share — product name, scheme, command, updater cache, artifact
  // spelling, home directory — comes from the selected brand manifest, so one
  // packaging lane per brand yields a shell that cannot collide with another
  // installed brand. `DSH_BRAND` selects it; `brands/birdcoder.json` is the
  // shipped brand.
  const brand = resolveBrand(env)
  const brandManifest = brandManifestPath(env)
  const shippedOemProfile = validateBrandOemProfile(brand, brandManifest)
  const releaseRepository = releaseRepositoryFields(brand, brandManifest)
  const githubRepository = env.GITHUB_REPOSITORY?.trim()
  if (githubRepository !== undefined && githubRepository !== '') {
    const expectedRepository = `${releaseRepository.owner}/${releaseRepository.repo}`
    if (githubRepository.toLowerCase() !== expectedRepository.toLowerCase()) {
      throw new Error(
        `desktop package: GITHUB_REPOSITORY ${JSON.stringify(githubRepository)} differs from brand ${JSON.stringify(brand.key)} `
        + `releaseRepository ${JSON.stringify(expectedRepository)} in ${brandManifest}`,
      )
    }
  }
  // The manifest owns the installed identity once a brand is selected; a
  // packaging input that names another product's application id is refused
  // instead of silently shipping that product's installer GUID.
  const selectedBrandInput = (env.DSH_BRAND ?? '').trim() !== '' || (env.DSH_BRAND_CONFIG ?? '').trim() !== ''
  const configuredAppId = env.DSH_DESKTOP_APP_ID?.trim()
  if (selectedBrandInput && configuredAppId !== undefined && configuredAppId !== '' && configuredAppId !== brand.desktop.appId) {
    throw new Error(
      `desktop package: DSH_DESKTOP_APP_ID ${JSON.stringify(configuredAppId)} differs from brand ${JSON.stringify(brand.key)} `
      + `appId ${JSON.stringify(brand.desktop.appId)} in ${brandManifest}; the brand manifest owns the application id`,
    )
  }
  const appId = resolveDesktopAppId({ ...env, DSH_DESKTOP_APP_ID: configuredAppId || brand.desktop.appId })
  const target = resolveDesktopBuildTarget(env, hostPlatform, hostArch)
  const { platform: resolvedPlatform, arch: resolvedArch } = desktopTargetPlatform(target)
  if (env.DSH_DESKTOP_UNSIGNED !== undefined && !['0', '1'].includes(env.DSH_DESKTOP_UNSIGNED)) {
    throw new Error('desktop package: DSH_DESKTOP_UNSIGNED must be 0 or 1')
  }
  const unsigned = env.DSH_DESKTOP_UNSIGNED === '1'
  // FORK DIVERGENCE: a deployment whose gateway serves a self-signed certificate
  // bakes the trust opt-in into its release, because the installed application
  // has no way to add a Chromium switch after packaging.
  const insecureTls = resolveDesktopInsecureTls(env)
  // FORK DIVERGENCE (upstream ships a per-user-only Windows installer): the fork
  // installs for all users. `perMachine` is what makes electron-builder request
  // elevation, register the installation in HKLM, and mark the updater metadata
  // `isAdminRightsRequired`, so an in-app update runs through the packaged
  // elevate helper rather than a per-user silent install. Lanes that must keep
  // installing without elevation — the native installer checks in
  // `scripts/test-windows-installer.mjs` — select `perUser` explicitly.
  const installMode = env.DSH_DESKTOP_INSTALL_MODE ?? 'perMachine'
  if (installMode !== 'perMachine' && installMode !== 'perUser') {
    throw new Error('desktop package: DSH_DESKTOP_INSTALL_MODE must be perMachine or perUser')
  }
  const skipNotarization = env.DSH_DESKTOP_MACOS_SKIP_NOTARIZATION === '1'
  if (env.DSH_DESKTOP_MACOS_SKIP_NOTARIZATION !== undefined && !['0', '1'].includes(env.DSH_DESKTOP_MACOS_SKIP_NOTARIZATION)) {
    throw new Error('desktop package: DSH_DESKTOP_MACOS_SKIP_NOTARIZATION must be 0 or 1')
  }
  if (skipNotarization && (unsigned || resolvedPlatform !== 'darwin')) throw new Error('Skipping notarization requires a signed macOS build')
  // FORK DIVERGENCE (upstream gates unsigned builds to Windows): the fork builds
  // its GitHub Release lane unsigned on every platform — no signing identity
  // or COS credential — so every macOS, Windows, and Linux artifact ships unsigned.
  const packagesMacOS = resolvedPlatform === 'darwin'
  const packagesWindows = resolvedPlatform === 'win32'

  // FORK DIVERGENCE (Linux packaging): the mandatory policy API identifies installed
  // clients as desktop-win or desktop-mac only (`desktopClientHeaders`), so Linux
  // builds embed no policy and local Linux packaging needs no policy origins.
  const policy = (packagesMacOS && unsigned) || resolvedPlatform === 'linux'
    ? undefined : resolveDesktopPolicyEnvironment(env)
  if (resolvedPlatform === 'win32') installWindowsDirectoryInstaller()
  const macOSSigning = packagesMacOS && !unsigned ? resolveMacOSSigningEnvironment(env) : undefined
  if (packagesMacOS && !unsigned && !skipNotarization) resolveMacOSNotarizationEnvironment(env)
  const buildPaths = desktopTargetBuildPaths(target, env)
  const output = desktopArtifactOutput(buildPaths, { unsigned, skipNotarization })
  let primaryRuntimeDestination
  let dshDestination
  let windowsCode = []
  // The native system platform package is consumed by absolute path: its
  // `bin/landlock-run` launcher has no extension to match the native-binary
  // pattern below, and an executable inside the archive cannot be spawned.
  const receiverBase = `lib/native/${resolvedPlatform}-${resolvedArch}/frame-forwarding`

  const unpack = [`${receiverBase}.json`, '**/*.{node,dylib,dll,so,exe}', '**/*.so.*', '**/spawn-helper', '**/@vscode/ripgrep-*/bin/rg',
    '**/node_modules/@deepseek-ai/node-addon-system-*/bin/**/*',
    `**/node_modules/@deepseek-ai/libreoffice-kit-${resolvedPlatform}-${resolvedArch}/**/*`,
    // LaunchServices needs the complete Computer Use application on disk for the selected architecture.
    '**/node_modules/@deepseek-ai/dsh-cua-macos/native/bin/**/*',
    // Windows starts the Computer Use helper from its publish directory, where the executable reads the
    // configuration files beside it from disk. ASAR entries are invisible to that process.

    '**/node_modules/@deepseek-ai/dsh-cua-windows/native/bin/**/*']
  // FORK DIVERGENCE: `apps/desktop/tsdown.config.ts` externalises every name in
  // this manifest's `dependencies`, so each of them has to resolve from
  // `app.asar/node_modules` when the Electron main process starts.
  // electron-builder builds that directory from `pnpm list --prod --json --depth
  // Infinity`, and `PnpmNodeModulesCollector` walks that tree with
  //
  //   const visit = async (key, value) => {
  //     if ((value?.dedupedDependenciesCount ?? 0) > 0) return
  //     …allDependencies.set(`${key}@${value.version}`, …)
  //   }
  //
  // and then, extracting the production graph,
  //
  //   if ((tree.dedupedDependenciesCount ?? 0) > 0) {
  //     const realDep = this.allDependencies.get(dependencyId)
  //     if (realDep) tree = realDep
  //     else { logSummary[PKG_DUPLICATE_REF_UNRESOLVED].push(dependencyId); return }
  //   }
  //
  // A deduplicated node is therefore recoverable only when some *reachable*
  // un-deduplicated occurrence of the same `name@version` was collected first.
  // pnpm 11 reports `debug@4.4.3` as deduplicated even on this manifest's own
  // direct edge, and the workspace's single un-deduplicated occurrence sits
  // behind an already-deduplicated ancestor under an unrelated package, so the
  // lookup misses and the subtree is orphaned from `productionGraph`: `hoist()`
  // never sees it and it is dropped with only a `cannot find path for
  // dependency dependencies=["debug@4.4.3"]` line in the log. The main process
  // then dies before its window opens, because
  // `builder-util-runtime/out/httpExecutor.js` reaches `require('debug')`
  // through `electron-updater` and Node throws `Cannot find module 'debug'`.
  //
  // Mapping the virtual-store directory explicitly is deterministic: `from` is
  // the real directory (the file walker does not traverse the
  // `node_modules/<name>` symlink a workspace install creates), `to` is where
  // the main bundle resolves that name from. Re-derive this list from a closure
  // audit of the packed `app.asar` — nested CommonJS `require()`s inside a
  // shipped dependency are where the collector loses packages.
  const externalisedRuntimePatches = ['debug'].map(name => {
    const linked = join(APP_ROOT, 'node_modules', name)
    if (!existsSync(linked)) {
      throw new Error(`desktop package: ${name} must be installed for the main process to launch; run pnpm install`)
    }
    return { from: realpathSync(linked), to: `node_modules/${name}`, filter: ['**/*'] }
  })
  const windowsSigner = packagesWindows && !unsigned
    ? createWindowsTokenSigner({
        certificateFile: env.DSH_DESKTOP_WINDOWS_CER_FILE,
        signTool: env.DSH_DESKTOP_WINDOWS_SIGNTOOL,
        tokenPin: env.DSH_DESKTOP_WINDOWS_TOKEN_PIN,
        keyContainer: env.DSH_DESKTOP_WINDOWS_KEY_CONTAINER,
        preserveSignature: async path => {
          for (const [sourceRoot, destinationRoot] of [[join(buildPaths.runtime, 'primary-runtime'), primaryRuntimeDestination], [buildPaths.dsh, dshDestination]]) {
            if (destinationRoot !== undefined && await preserveWindowsRuntimeSignature(path, {
              sourceRoot, destinationRoot, runDirectory: env.DSH_DESKTOP_PACKAGING_RUN_DIR,
            })) return true
          }
          return false
        },
      })
    : undefined
  if (windowsSigner !== undefined) {
    installWindowsNsisBootstrapSigner({ sign: windowsSigner })
  }
  const update = unsigned ? undefined : resolveDesktopAutoUpdateConfig(env, resolvedPlatform, resolvedArch)
  if (preparedRuntime !== undefined) buildPaths.dsh = preparedRuntime
  // electron-builder merges extraMetadata into the packaged manifest, so a build version here reaches
  // the artifact names, the update feed, and the installed app.getVersion() the updater compares against.
  const applicationManifest = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'))
  const productVersion = applicationManifest.version
  // FORK DIVERGENCE (AGENTS.md, "Desktop application identity"): Electron reads
  // `app.name` from the packaged manifest's `productName`, not from this
  // configuration, and every path Electron derives from it — userData, the
  // Chromium single-instance lock, logs, the updater cache — would otherwise be
  // shared with an installed upstream desktop application.
  // Packaging stops here rather than shipping a shell that quits the other app.
  // An OEM brand carries its own name through the manifest, so the repository
  // manifest only has to match the shipped brand.
  if (brand.key === DEFAULT_BRAND_KEY && applicationManifest.productName !== brand.desktop.productName) {
    throw new Error(`desktop package: apps/desktop/package.json must declare productName ${JSON.stringify(brand.desktop.productName)}; `
      + `found ${JSON.stringify(applicationManifest.productName ?? null)}`)
  }
  const buildVersion = resolveDesktopBuildVersion(env, productVersion)
  const packaged = resolveDesktopBuildCommit(env)
  // FORK DIVERGENCE (upstream relies on `installer.nsh`'s own fallback, which
  // spells the win-x64 target directory): `beforePack` below compiles the
  // installer's native helper into `join(buildPaths.root, 'installer-ui')`, one
  // directory per release target, but `installer.nsh` resolves its
  // `INSTALLER_BUILD_DIR` fallback from `${__FILEDIR__}` — the repo-owned
  // scripts directory — with a hardcoded `targets\win-x64` segment. Every
  // Windows target therefore read the x64 directory, which works on win-x64 by
  // coincidence and fails on win-arm64 with `...\win-x64\installer-ui\
  // window-frame.dll -> no files found`. Hand NSIS the resolved per-target path
  // instead of letting it guess, exactly as `test-windows-installer.mjs` does.
  const nsisInclude = packagesWindows ? writeWindowsInstallerInclude(buildPaths.root) : undefined
  // ELECTRON-BUILDER LIFECYCLE: `beforeBuild` is only invoked from
  // `installAppDependencies`, which returns early when `npmRebuild: false`
  // (the fork disables the rebuild walk so it cannot follow workspace
  // junctions). Keep the hook for callers that invoke it directly, and call the
  // same preparation from the unconditional `beforePack` hook so Windows NSIS
  // bitmaps, strings and the native helper exist on every Windows target,
  // including win-arm64.
  const prepareWindowsInstallerResources = async () => {
    if (resolvedPlatform !== 'win32') return
    await promisify(execFile)('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
      fileURLToPath(new URL('./prepare-windows-installer.ps1', import.meta.url)),
      '-OutputDirectory', join(buildPaths.root, 'installer-ui')], {
      env: scrubWindowsSigningEnvironment(env), windowsHide: true,
    })
    await writeFile(join(buildPaths.root, 'installer-ui', 'strings.nsh'), renderInstallerStrings(readInstallerLocales(), brand.desktop.productName), 'utf8')
    // The native helper draws the restart banner title and the report headers,
    // so its product name is generation-time copy as well; the checked-in
    // `installer-product-name.h` includes this file and falls back when absent.
    await writeFile(
      join(buildPaths.root, 'installer-ui', PRODUCT_HEADER_FILENAME),
      renderInstallerProductHeader(brand.desktop.productName),
      'utf8',
    )
    if (windowsSigner !== undefined) {
      await windowsSigner({ path: join(buildPaths.root, 'installer-ui', 'window-frame.dll'), hash: 'sha256', isNest: false })
    }
  }
  return {
    appId,
    // FORK DIVERGENCE (AGENTS.md, "Desktop application identity"): upstream
    // registers `dsh`, the same scheme its own desktop application claims, so the
    // two installed applications overwrite each other's protocol registration.
    // Both schemes the brand owns are declared with the operating system: the
    // short product scheme for product links, and the reverse-domain application
    // id that RFC 8252 sections 7.1 and 8.4 recommend for the private-use login
    // redirect. The shell registers the callback the OEM profile names from this
    // pair, and macOS can only route a scheme its bundle declares.
    protocols: [{ name: brand.desktop.productName, schemes: [brand.desktop.protocol, appId] }],
    extraMetadata: {
      // Electron names the application after the packaged manifest, and
      // electron-builder merges only `extraMetadata` into it, so an OEM brand's
      // product name has to travel here as well as in `productName` below.
      productName: brand.desktop.productName,
      dshDesktopAppId: appId,
      // Deployments distribution: the update configuration endpoint and the
      // feed hosts this build may follow.
      //
      // Every build carries the block: the shipped default points at the fork's
      // own Deployments deployment, so an installed client resolves its update
      // facts over the public anonymous surface instead of a packaged
      // `app-update.yml` that can only be corrected by shipping a release. The
      // environment still wins, so a qualification or a private deployment can
      // point at its own instance without editing the tree.
      ...(() => {
        const productKey = env.DSH_DESKTOP_PRODUCT_KEY ?? brand.desktop.updateProductKey
        const configUrl = env.DSH_DESKTOP_UPDATE_CONFIG_URL ?? brand.desktop.updateConfigUrl
        // A brand with no Deploy distribution keeps the packaged
        // `app-update.yml` as its only update source.
        if (productKey === undefined || configUrl === undefined) return {}
        return {
          dshDesktopDistribution: {
            productKey,
            configUrl,
            allowedHosts: (
              env.DSH_DESKTOP_UPDATE_ALLOWED_HOSTS === undefined
                ? brand.desktop.updateAllowedHosts
                : env.DSH_DESKTOP_UPDATE_ALLOWED_HOSTS.split(',')
            )
              .map(value => value.trim())
              .filter(value => value !== ''),
          },
        }
      })(),
      // Read by `src/tls-trust.ts` before the first window: this release accepts
      // a gateway certificate it cannot verify.
      ...(insecureTls ? { dshDesktopInsecureTls: true } : {}),
      dshDesktopUpdateChannel: update?.channel ?? resolveDesktopUpdateChannel(env),
      ...(policy === undefined ? {} : { dshMandatoryUpdatePolicy: policy }),
      ...buildVersion === productVersion ? {} : { version: buildVersion },
      ...packaged === undefined ? {} : { dshBuildCommit: packaged.commit, dshBuildDirty: packaged.dirty },
    },
    // FORK DIVERGENCE: the BirdCoder mark, generated from the canonical product
    // raster by scripts/generate-icons.mjs; the scoped package name cannot become
    // a safe executable name, so pin a plain one for every platform's binary and
    // installer path, and spell artifacts the way the release contract's
    // exact-name assertion demands. Upstream appends `-unsigned`; the fork does
    // not, because `scripts/release/assemble-github-release.ts` asserts the exact
    // file names on all six release lanes AND parses the updater metadata's
    // `files[].url` against the same spelling, so an appended marker fails the
    // release instead of protecting it. Unsigned and signed runs stay apart by
    // their output directory (`unsigned-artifacts/` and `artifacts/`); only the
    // internal `--skip-notarization` mode carries upstream's `-unnotarized` marker,
    // with its own `unnotarized-artifacts/` directory.
    productName: brand.desktop.productName,
    // The default copyright uses author.name; this line names the product instead (upstream).
    copyright: `Copyright © ${new Date().getFullYear()} \${productName}`,
    executableName: brand.desktop.executableName,
    artifactName: `${brand.desktop.artifactPrefix}-\${version}-\${os}-\${arch}${skipNotarization ? '-unnotarized' : ''}.\${ext}`,
    directories: {
      output: output.directory,
      buildResources: 'build',
    },
    asar: true,
    // Native runtime modules are prepared for the target before electron-builder runs.
    // The default rebuild walk follows workspace junctions and can fail on unreadable
    // entries in sibling checkouts, so it must not rescan the source workspace here.
    npmRebuild: false,
    electronDist: buildPaths.electron,
    electronFuses: { runAsNode: true },
    beforeBuild: async () => {
      await prepareWindowsInstallerResources()
      // A falsy result tells electron-builder to omit its production node_modules collection.
      return true
    },
    files: [
      // FORK DIVERGENCE: upstream lists every preload entry by name; the fork
      // ships `lib/*.js` and `lib/*.cjs` instead so a new preload never needs a
      // second edit here, and adds only the welcome subdirectory a top-level
      // glob cannot reach.
      'lib/*.js',
      'lib/*.cjs',
      'lib/welcome/**/*',
      'lib/preload-app.cjs',
      'lib/preload-mandatory.cjs',
      'lib/preload-platform-account.cjs',
      'lib/preload-update-dialog.cjs',
      'lib/preload-welcome.cjs',
      ...sharedTextureAddonNames(resolvedPlatform).map(name => `lib/native/${resolvedPlatform}-${resolvedArch}/${name}.node`),
      ...(sharedTextureAddonNames(resolvedPlatform).includes('frame-forwarding') ? [`${receiverBase}.json`, `${receiverBase}.LICENSE`] : []),
      'native/shared-texture/win-delay-load.LICENSE',
      'renderer/**/*',
      windowIcon,
      'package.json',
      '!node_modules/**/*.{js,cjs,mjs,ts,cts,mts,css}.map',
      '!node_modules/**/*.tsbuildinfo',
      { from: buildPaths.dsh, to: 'dsh', filter: ['**/*'] },
      // electron-builder excludes a source directory's root node_modules.
      { from: join(buildPaths.dsh, 'node_modules'), to: 'dsh/node_modules', filter: ['**/*'] },
      // The main process's externalised imports that the pnpm collector drops;
      // see the block above `unpack` for the mechanism and the evidence.
      ...externalisedRuntimePatches,
    ],
    asarUnpack: unpack,
    extraResources: [
      { from: buildPaths.runtime, to: 'runtime' },
      // The packaged shell reads its brand identity from `resources/brand.json`;
      // `src/brand.ts` resolves the brand home from it before any plugin mounts.
      { from: brandManifest, to: 'brand.json' },
      // Optional deployment profile beside the manifest: `brands/<key>.oem.json`
      // ships as `resources/oem.json` and becomes the default `DSH_OEM_CONFIG`.
      ...shippedOemProfile === undefined ? [] : [{ from: shippedOemProfile, to: 'oem.json' }],
      // FORK DIVERGENCE: `src/main.ts` reads the About-panel icon from
      // `process.resourcesPath/icon.png` in a packaged app. Upstream dropped that
      // copy when it renamed the artwork, so the About panel fell back to no icon
      // at all; this ships the BirdCoder raster generated by scripts/generate-icons.mjs.
      { from: fileURLToPath(new URL('../resources/icon-windows.png', import.meta.url)), to: 'icon.png' },
      // Windows tray bitmaps; macOS keeps the Dock and ships no menu bar icon.
      ...(packagesWindows ? [{ from: fileURLToPath(new URL('../resources/tray-windows.ico', import.meta.url)), to: 'tray.ico' }] : []),
    ],
    mac: {
      icon: icons.mac,
      category: 'public.app-category.developer-tools',
      // macOS matches the application locale against this bundle, not Electron Framework resources.
      extendInfo: {
        CFBundleLocalizations: ['en', 'zh_CN', 'ja', 'es', 'fr', 'de', 'ru', 'pt'],
        NSMicrophoneUsageDescription: `${brand.displayName} uses your microphone to transcribe speech into message drafts.`,
      },
      // Ad-hoc signing keeps the modified Electron executable runnable without a Developer ID.
      identity: unsigned ? '-' : macOSSigning?.signingIdentity,
      // Hardened runtime and forced signing are code-signing flags: with no release
      // identity to carry the runtime, asking for it only makes electron-builder
      // complain about the ad-hoc signature above.
      forceCodeSigning: !unsigned,
      hardenedRuntime: !unsigned,
      entitlements: fileURLToPath(new URL('./macos-entitlements.plist', import.meta.url)),
      entitlementsInherit: fileURLToPath(new URL('./macos-entitlements.plist', import.meta.url)),
      // Prepared runtime files retain their signatures; PAK resources are sealed by their enclosing bundle.
      signIgnore: ['/Contents/Resources/app\\.asar\\.unpacked/dsh(?:/|$)', '/Contents/Resources/runtime/primary-runtime(?:/|$)', '\\.pak$'],
      notarize: !unsigned && !skipNotarization,
      // FORK DIVERGENCE (upstream narrows unsigned builds to the DMG alone): the
      // fork's unsigned lane publishes the same asset set as the signed one, and
      // the release contract requires the ZIP beside the DMG on macOS.
      target: ['dmg', 'zip'],
    },
    dmg: {
      format: 'ULMO',
      sign: !unsigned,
      // FORK DIVERGENCE (upstream suppresses it): `writeUpdateInfo: false` makes
      // dmg-builder skip `createBlockmap` entirely, so the release loses both the
      // `.dmg.blockmap` asset and the DMG's entry in `latest-mac.yml` — and
      // `scripts/release/assemble-github-release.ts` requires both for macOS.
      writeUpdateInfo: true,
    },
    beforePack: async context => {
      // `npmRebuild: false` makes electron-builder skip `beforeBuild`, so the
      // real release entry (no fixture `preparedRuntime` override) prepares the
      // Windows installer assets here. Fixture callers pass `preparedRuntime`
      // and invoke `beforeBuild` explicitly when testing that preparation.
      if (preparedRuntime === undefined) await prepareWindowsInstallerResources()
      await verifySharedTextureAddons(fileURLToPath(new URL('..', import.meta.url)), { platform: resolvedPlatform, arch: resolvedArch })
      const office = await officePackageDirectories(buildPaths.dsh, { platform: resolvedPlatform, arch: resolvedArch })
      const patterns = office.map(directory => `**/${relative(buildPaths.dsh, directory).split(sep).join('/')}/**/*`)
      const existing = context.packager.config.asarUnpack ?? []
      context.packager.config.asarUnpack = [...(typeof existing === 'string' ? [existing] : existing), ...patterns]
      if (packagesWindows) windowsCode = await prepareWindowsAsarUnpack(context, buildPaths.dsh)
      if (windowsSigner !== undefined) {
        primaryRuntimeDestination = join(context.appOutDir, 'resources', 'runtime', 'primary-runtime')
        dshDestination = join(context.appOutDir, 'resources', 'app.asar.unpacked', 'dsh')
      }
      if (policy === undefined) return
      const { resolveDesktopPolicyConfig } = await import('../lib/types/mandatory-update-policy.js')
      resolveDesktopPolicyConfig(policy)
    },
    afterPack: async context => {
      const { verifyDesktopRuntime } = await import('../lib/types/runtime-tree.js')
      const resourcesDir = context.packager.getResourcesDir(context.appOutDir)
      // Unit-test fixtures pass placeholder paths; a real packaged tree always
      // has `resources/` once electron-builder reaches afterPack.
      if (existsSync(resourcesDir)) writeLegacyBrandManifest(resourcesDir, brandManifest, brand.key)
      // FORK DIVERGENCE (AGENTS.md, "Desktop application identity"): the identity is
      // verified on the artifact — the packaged manifest is what Electron reads, and
      // the packaged app-update.yml is what electron-updater reads — rather than on
      // the configuration that produced it. The macOS update lane writes the
      // configuration itself and names the fork's own cache directory; the other
      // lanes rewrite the one electron-builder wrote, which names the cache
      // directory after the scoped package `name` and cannot be overridden. A shell
      // that ships no configuration runs a disabled updater and owns no cache.
      if (resolvedPlatform === 'darwin' && update !== undefined) {
        await writeMacOSAppUpdateConfig(resourcesDir, resolveMacOSAppUpdateFeed(context.packager.config.publish),
          brand.desktop.updaterCacheDirName)
      }
      else {
        writePackagedUpdaterCacheDir(resourcesDir, brand.desktop.updaterCacheDirName)
      }
      verifyPackagedApplicationIdentity(resourcesDir, {
        productName: context.packager.appInfo.productName,
        updaterCacheDirName: brand.desktop.updaterCacheDirName,
      })
      // The bundled runtime declares whichever version prepared it: the product version for an ordinary
      // release, and a rewritten one for installed-update qualification.
      await verifyDesktopRuntime(buildPaths.dsh,
        preparedRuntimeVersion ?? productVersion, { platform: resolvedPlatform, arch: resolvedArch })
      // Unsigned Windows builds skip electron-builder's afterSign hook.
      if (packagesWindows && unsigned) await verifyWindowsAsarUnpack(buildPaths.dsh, resourcesDir, windowsCode)
    },
    afterSign: async context => {
      if (windowsSigner !== undefined) {
        await signWindowsCode(context.appOutDir, {
          thumbprint: new X509Certificate(await readFile(env.DSH_DESKTOP_WINDOWS_CER_FILE)).fingerprint.replaceAll(':', ''),
          sign: windowsSigner,
          record: event => recordPackagingEvent(env.DSH_DESKTOP_PACKAGING_RUN_DIR, event),
        })
        await verifyWindowsAsarUnpack(buildPaths.dsh, context.packager.getResourcesDir(context.appOutDir), windowsCode)
      }
      if (context.electronPlatformName !== 'darwin') return
      // An unsigned run carries no Developer ID signature to verify, and resolving
      // the signing identity here would demand exactly the credentials the mode
      // drops. The release lane still reaches the block below.
      if (unsigned) return
      const appPath = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
      if (update !== undefined) {
        await verifyMacOSAppUpdateConfig(appPath, resolveMacOSAppUpdateFeed(context.packager.config.publish),
          brand.desktop.updaterCacheDirName)
      }
      verifyMacOSSignatureAfterSign(context, macOSSigning ?? resolveMacOSSigningEnvironment(env))
    },
    artifactBuildCompleted: artifact => {
      if (unsigned || !artifact.file.endsWith('.dmg')) return
      if (skipNotarization) {
        verifyMacOSDiskImageSignature(artifact.file, macOSSigning ?? resolveMacOSSigningEnvironment(env))
        return
      }
      return notarizeMacOSDiskImageArtifact(
        artifact,
        env,
        macOSSigning ?? resolveMacOSSigningEnvironment(env),
      )
    },
    win: {
      icon: icons.win,
      forceCodeSigning: !unsigned,
      signtoolOptions: {
        sign: windowsSigner,
        publisherName: windowsSigner === undefined ? undefined : resolveWindowsUpdatePublisher(env.DSH_DESKTOP_WINDOWS_CER_FILE),
        signingHashAlgorithms: ['sha256'],
      },
      // FORK DIVERGENCE (upstream ships the NSIS installer alone): the release
      // contract publishes a portable ZIP beside it, on both architectures.
      target: ['nsis', 'zip'],
    },
    // The static AppImage runtime avoids libfuse2. Recheck first launch as a regular user after upgrades.
    ...(resolvedPlatform === 'linux' ? { toolsets: { appimage: '1.0.3' } } : {}),
    linux: {
      syncDesktopName: true,
      icon: icons.linux,
      category: 'Development',
      synopsis: 'Desktop agent harness',
      maintainer: 'SDKWork AI <support@sdkwork.com>',
      vendor: 'SDKWork AI',
      // FORK DIVERGENCE (upstream ships the AppImage alone): the release contract
      // publishes four formats per architecture, and AppImage, deb, and rpm are
      // the three that also carry updater metadata.
      target: ['AppImage', 'deb', 'rpm', 'tar.gz'],
    },
    deb: { packageName: brand.desktop.executableName },
    rpm: { packageName: brand.desktop.executableName },
    nsis: {
      uninstallDisplayName: '${productName}',
      installerSidebar: join(buildPaths.root, 'installer-ui', 'uninstaller-sidebar.bmp'),
      uninstallerSidebar: join(buildPaths.root, 'installer-ui', 'uninstaller-sidebar.bmp'),
      include: nsisInclude ?? fileURLToPath(new URL('./installer.nsh', import.meta.url)),
      oneClick: false,
      perMachine: installMode === 'perMachine',
      // FORK DIVERGENCE (AGENTS.md, "Windows installer page sequence"): upstream
      // ships `false` and the fork must keep it. The branded welcome page owns the
      // directory — it renders the path row and `InstallerPreflight` writes the
      // chosen path back into `$INSTDIR` (`installer/path.nsh`) — so `true` only
      // compiles in the stock `MUI_PAGE_DIRECTORY`, which asks for the same folder
      // a second time on an unbranded classic-Win32 page. `installer.nsh` defines
      // its `InstallerInheritedPre` no-op precisely for the `false` shape.
      allowToChangeInstallationDirectory: false,
      // The release contract publishes exactly one installer per Windows target,
      // so the differential payload's `.exe.blockmap` sibling must not appear.
      // A ZIP payload also spares the installer NSIS's temporary-directory copy.
      differentialPackage: false,
      useZip: true,
      installerLanguages: readInstallerLocales().map(locale => locale.id),
      installerIcon: icons.win,
      uninstallerIcon: icons.win,
      installerHeaderIcon: icons.win,
    },
    // A publish provider is what makes electron-builder write the updater
    // metadata at all, and the release contract requires all four channel files
    // beside the installers. Naming the fork's own repository keeps the metadata
    // honest about where the desktop shell resolves updates from; packaging
    // always runs with `--publish never`, so the provider is never contacted.
    // Leaving `channel` unset keeps the `latest` names the contract asserts.
    publish: update === undefined
      ? [{ provider: 'github', ...releaseRepository }]
      : [{ provider: 'generic', url: update.publicUrl }],
    // The static AppImage toolset carries native runtimes for every
    // architecture; the legacy 0.0.0 toolset falls back to its x64 runtime when
    // packaging arm64, which would ship an amd64 AppImage under an arm64 name.
    toolsets: { appimage: '1.0.3' },
    detectUpdateChannel: false,
  }
}
