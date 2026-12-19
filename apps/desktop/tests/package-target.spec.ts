// WORKSPACE-PATH:allow-fixture: fixtures name a foreign checkout root, drive, or home directory to exercise path handling,
// so the literal is the value under assertion rather than a binding this build resolves
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  desktopElectronBuilderArguments,
  desktopElectronBuilderEnvironment,
  parseDesktopPackageInvocation,
  resolveDesktopPackageTarget,
  selectDesktopPackagingEnvironment,
  withoutDesktopUploadCredentials,
  withoutWindowsSigningEnvironment,
} from '../scripts/package-target.ts'

describe('desktop package target', () => {
  it('selects matching runtime and electron-builder architectures', () => {
    expect(resolveDesktopPackageTarget('mac-arm64', 'darwin', 'arm64')).toMatchObject({
      platform: 'darwin', arch: 'arm64', builderPlatform: '--mac', builderArch: '--arm64',
    })
    expect(resolveDesktopPackageTarget('mac-x64', 'darwin', 'x64')).toMatchObject({
      platform: 'darwin', arch: 'x64', builderPlatform: '--mac', builderArch: '--x64',
    })
    expect(resolveDesktopPackageTarget('win-x64', 'win32', 'x64')).toMatchObject({
      platform: 'win32', arch: 'x64', builderPlatform: '--win', builderArch: '--x64',
    })
    // FORK DIVERGENCE: the release contract covers six targets, so Windows arm64
    // and both Linux architectures map to their own builder selectors too.
    expect(resolveDesktopPackageTarget('win-arm64', 'win32', 'arm64')).toMatchObject({
      platform: 'win32', arch: 'arm64', builderPlatform: '--win', builderArch: '--arm64',
    })
    expect(resolveDesktopPackageTarget('linux-x64', 'linux', 'x64')).toMatchObject({
      platform: 'linux', arch: 'x64', builderPlatform: '--linux', builderArch: '--x64',
    })
    expect(resolveDesktopPackageTarget('linux-arm64', 'linux', 'arm64')).toMatchObject({
      platform: 'linux', arch: 'arm64', builderPlatform: '--linux', builderArch: '--arm64',
    })
  })

  it('builds official Ubuntu AppImages by default', () => {
    const invocation = parseDesktopPackageInvocation([], 'linux', 'x64')
    expect(invocation.unsigned).toBe(false)
    expect(desktopElectronBuilderArguments(invocation.target, false)).toContain('--linux')
    expect(desktopElectronBuilderArguments(invocation.target, true)).toContain('--dir')
  })

  it('allows an Apple Silicon host to build the Intel target through Rosetta', () => {
    expect(resolveDesktopPackageTarget('mac-x64', 'darwin', 'arm64').arch).toBe('x64')
  })

  it('rejects unsupported targets and hosts before building', () => {

    expect(() => resolveDesktopPackageTarget('freebsd-x64', 'linux', 'x64')).toThrow(/unsupported target/u)
    expect(() => resolveDesktopPackageTarget('win-x64', 'darwin', 'arm64')).toThrow(/Windows build host/u)
    expect(() => resolveDesktopPackageTarget('linux-x64', 'darwin', 'arm64')).toThrow(/Linux build host/u)
    expect(() => resolveDesktopPackageTarget('mac-arm64', 'darwin', 'x64')).toThrow(/Apple Silicon/u)
    expect(() => resolveDesktopPackageTarget('mac-arm64', 'linux', 'arm64')).toThrow(/macOS/u)
    expect(() => resolveDesktopPackageTarget('mac-x64', 'darwin', 'ppc64')).toThrow(/Rosetta/u)
    // Cross-architecture Windows and Linux builds would bundle host-architecture
    // native modules, so the platform check runs before any preparation.
    expect(() => resolveDesktopPackageTarget('linux-arm64', 'linux', 'x64')).toThrow(/arm64 build host/u)
    expect(() => resolveDesktopPackageTarget('win-arm64', 'win32', 'x64')).toThrow(/arm64 build host/u)
  })

  it('parses installer and unpacked-directory invocations', () => {
    expect(parseDesktopPackageInvocation(['mac-arm64'], 'darwin', 'arm64').directory).toBe(false)
    expect(parseDesktopPackageInvocation(['mac-arm64', '--dir'], 'darwin', 'arm64').directory).toBe(true)
    expect(parseDesktopPackageInvocation([], 'darwin', 'arm64').target.name).toBe('mac-arm64')
    expect(parseDesktopPackageInvocation(['--prepare-only'], 'darwin', 'arm64').prepareOnly).toBe(true)
    expect(parseDesktopPackageInvocation(['--check'], 'darwin', 'arm64').check).toBe(true)
    expect(parseDesktopPackageInvocation(['win-x64', '--check', '--unsigned'], 'win32', 'x64')).toMatchObject({ check: true, unsigned: true })
    expect(() => parseDesktopPackageInvocation(['mac-arm64', 'mac-x64'], 'darwin', 'arm64'))
      .toThrow(/at most one target/u)
  })

  it('parses a build version, including the separator a pnpm run script forwards', () => {
    expect(parseDesktopPackageInvocation(['mac-arm64'], 'darwin', 'arm64').requestedBuildVersion).toBeUndefined()
    expect(parseDesktopPackageInvocation(['mac-arm64', '--build-version', '0.1.6-alpha.2.20260921.1'], 'darwin', 'arm64')
      .requestedBuildVersion).toBe('0.1.6-alpha.2.20260921.1')
    expect(parseDesktopPackageInvocation(['mac-arm64', '--build-version', 'auto'], 'darwin', 'arm64')
      .requestedBuildVersion).toBe('auto')
    // A run script's preset arguments come first, so pnpm forwards the separator after the target.
    expect(parseDesktopPackageInvocation(['mac-arm64', '--', '--build-version', 'auto'], 'darwin', 'arm64'))
      .toMatchObject({ requestedBuildVersion: 'auto', target: { name: 'mac-arm64' } })
    expect(parseDesktopPackageInvocation(['--', '--check'], 'darwin', 'arm64').check).toBe(true)
    expect(() => parseDesktopPackageInvocation(['mac-arm64', '--build-version', '  '], 'darwin', 'arm64'))
      .toThrow(/--build-version requires a value/u)
  })

  it('parses an explicit OEM domain, including the separator a pnpm run script forwards', () => {
    expect(parseDesktopPackageInvocation(['mac-arm64'], 'darwin', 'arm64').oemDomain).toBeUndefined()
    expect(parseDesktopPackageInvocation(['mac-arm64', '--oem-domain', 'acme.example'], 'darwin', 'arm64').oemDomain)
      .toBe('acme.example')
    expect(parseDesktopPackageInvocation(['mac-arm64', '--', '--oem-domain', 'acme.example'], 'darwin', 'arm64'))
      .toMatchObject({ oemDomain: 'acme.example', target: { name: 'mac-arm64' } })
    expect(() => parseDesktopPackageInvocation(['mac-arm64', '--oem-domain', ' '], 'darwin', 'arm64'))
      .toThrow(/--oem-domain requires a value/u)
  })

  it('keeps electron-builder publishing disabled for the separate validated upload', () => {
    const target = resolveDesktopPackageTarget('mac-arm64', 'darwin', 'arm64')
    expect(desktopElectronBuilderArguments(target, false)).toEqual([
      'exec',
      'electron-builder',
      '--config',
      'electron-builder.config.mjs',
      '--mac',
      '--arm64',
      '--publish',
      'never',
    ])
    expect(desktopElectronBuilderArguments(target, true)).toContain('--dir')
  })

  it('accepts unsigned artifacts on every released target and rejects preparation-only use', () => {
    expect(parseDesktopPackageInvocation(['win-x64', '--unsigned'], 'win32', 'x64').unsigned).toBe(true)
    expect(parseDesktopPackageInvocation(['win-x64'], 'win32', 'x64').unsigned).toBe(false)
    expect(parseDesktopPackageInvocation(['--unsigned', '--dir'], 'win32', 'x64')).toMatchObject({
      unsigned: true, directory: true,
    })
    // FORK DIVERGENCE: every published target is packaged without signing or
    // notarization credentials, so `--unsigned` is a general mode rather than
    // the Windows-only escape hatch upstream keeps it as. Upstream's macOS rows
    // below cover the two macOS targets with and without `--dir`.
    for (const name of ['mac-arm64', 'mac-x64']) {
      expect(parseDesktopPackageInvocation([name, '--unsigned'], 'darwin', 'arm64').unsigned).toBe(true)
      expect(parseDesktopPackageInvocation([name, '--unsigned', '--dir'], 'darwin', 'arm64').directory).toBe(true)
    }
    for (const [name, hostPlatform, hostArch] of [
      ['mac-arm64', 'darwin', 'arm64'],
      ['mac-x64', 'darwin', 'arm64'],
      ['win-arm64', 'win32', 'arm64'],
      ['linux-x64', 'linux', 'x64'],
      ['linux-arm64', 'linux', 'arm64'],
    ] as const) {
      expect(parseDesktopPackageInvocation([name, '--unsigned'], hostPlatform, hostArch)).toMatchObject({
        unsigned: true, target: { name },
      })
    }
    expect(() => parseDesktopPackageInvocation(['--unsigned', '--prepare-only'], 'win32', 'x64'))
      .toThrow(/cannot use --prepare-only/u)
  })

  it('removes ambient certificate inputs for unsigned builds and overrides an inherited signing mode', () => {
    const environment = {
      DSH_DESKTOP_APP_ID: 'com.example.desktop',
      DSH_DESKTOP_WINDOWS_TOKEN_PIN: 'token-secret',
      CSC_LINK: 'private.pfx',
      CSC_KEY_PASSWORD: 'secret',
      WIN_CSC_LINK: 'windows.pfx',
      CSC_IDENTITY_AUTO_DISCOVERY: 'true',
      APPLE_API_KEY: 'private.p8',
      APPLE_APP_SPECIFIC_PASSWORD: 'apple-secret',
      DSH_DESKTOP_MACOS_SIGNING_IDENTITY: 'Example Company (TEAMID1234)',
      DSH_DESKTOP_MACOS_TEAM_ID: 'TEAMID1234',
      DSH_DESKTOP_MACOS_PACK_CONCURRENCY: '2',
      DSH_DESKTOP_UNSIGNED: '1',
    }
    expect(desktopElectronBuilderEnvironment(environment, true)).toEqual({
      DSH_DESKTOP_APP_ID: 'com.example.desktop',
      DSH_DESKTOP_MACOS_PACK_CONCURRENCY: '2',
      CSC_IDENTITY_AUTO_DISCOVERY: 'false',
      DSH_DESKTOP_UNSIGNED: '1',
    })
    expect(desktopElectronBuilderEnvironment(environment, false)).toEqual({ ...environment, DSH_DESKTOP_UNSIGNED: '0' })
  })

  it.each([false, true])('pins the Windows archive filter for the NSIS decoder (unsigned: %s)', (unsigned) => {
    expect(desktopElectronBuilderEnvironment({
      DSH_DESKTOP_TARGET_PLATFORM: 'win32', ELECTRON_BUILDER_7Z_FILTER: 'ARM64',
    }, unsigned).ELECTRON_BUILDER_7Z_FILTER).toBe('BCJ')
    expect(desktopElectronBuilderEnvironment({
      DSH_DESKTOP_TARGET_PLATFORM: 'darwin', ELECTRON_BUILDER_7Z_FILTER: 'ARM',
    }, unsigned).ELECTRON_BUILDER_7Z_FILTER).toBe('ARM')
  })

  it('keeps Windows signing fields out of build and runtime preparation subprocesses', () => {
    expect(withoutWindowsSigningEnvironment({
      DSH_DESKTOP_WINDOWS_CER_FILE: 'C:\\release\\server.cer',
      DSH_DESKTOP_WINDOWS_TOKEN_PIN: 'token-secret',
      DSH_DESKTOP_WINDOWS_KEY_CONTAINER: 'container',
      DSH_DESKTOP_WINDOWS_SIGNTOOL: 'C:\\tools\\signtool.exe',
      DSH_DESKTOP_AUTO_UPDATE_ENV: 'production',
    })).toEqual({ DSH_DESKTOP_AUTO_UPDATE_ENV: 'production' })
  })

  it('keeps COS credentials out of every packaging subprocess', () => {
    expect(withoutDesktopUploadCredentials({
      DOWNLOAD_TEST_ORIGIN: 'https://desktop-updates.example.com',
      DOWNLOAD_TEST_COS_BUCKET: 'test-download-bucket',
      DOWNLOAD_TEST_COS_SECRET_ID: 'test-id',
      DOWNLOAD_TEST_COS_SECRET_KEY: 'test-key',
      DOWNLOAD_PROD_COS_BUCKET: 'production-download-bucket',
      DOWNLOAD_PROD_COS_SECRET_ID: 'production-id',
      DOWNLOAD_PROD_COS_SECRET_KEY: 'production-key',
      DSH_DESKTOP_AUTO_UPDATE_ENV: 'production',
    })).toEqual({
      DOWNLOAD_TEST_ORIGIN: 'https://desktop-updates.example.com',
      DOWNLOAD_TEST_COS_BUCKET: 'test-download-bucket',
      DOWNLOAD_PROD_COS_BUCKET: 'production-download-bucket',
      DSH_DESKTOP_AUTO_UPDATE_ENV: 'production',
    })
  })
})

it('allows skipping notarization only for signed macOS packages', () => {
  expect(parseDesktopPackageInvocation(['mac-arm64'], 'darwin', 'arm64').skipNotarization).toBe(false)
  expect(parseDesktopPackageInvocation(['mac-arm64', '--skip-notarization'], 'darwin', 'arm64').skipNotarization).toBe(true)
  for (const flag of ['--unsigned', '--prepare-only']) {
    expect(() => parseDesktopPackageInvocation(['mac-arm64', '--skip-notarization', flag], 'darwin', 'arm64')).toThrow(/requires a signed macOS build/u)
  }
  expect(() => parseDesktopPackageInvocation(['win-x64', '--skip-notarization'], 'win32', 'x64')).toThrow(/requires a signed macOS build/u)
})

describe('desktop packaging environment selection', () => {
  it('takes the Windows application identifier from the platform dotenv, not the ambient environment', async () => {
    // FORK DIVERGENCE regression: the dotenv lane owns its release settings and
    // excludes stale ambient ones, so a local Windows run must never require an
    // exported DSH_DESKTOP_APP_ID the file already carries.
    const directory = await mkdtemp(join(tmpdir(), 'dsh-package-target-'))
    try {
      await mkdir(join(directory, 'packaging'), { recursive: true })
      await writeFile(join(directory, 'packaging', 'windows.env'), 'DSH_DESKTOP_APP_ID=com.example.windows\n')
      const selected = selectDesktopPackagingEnvironment(
        { platform: 'win32' }, { unsigned: true, prepareOnly: false },
        { PATH: 'build-tools', DSH_DESKTOP_APP_ID: 'com.stale.desktop' }, directory,
      )
      expect(selected?.DSH_DESKTOP_APP_ID).toBe('com.example.windows')
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('re-applies the fork identity over the configuration-free macOS defaults', () => {
    const selected = selectDesktopPackagingEnvironment(
      { platform: 'darwin' }, { unsigned: true, prepareOnly: false },
      { PATH: 'build-tools', DSH_DESKTOP_APP_ID: 'com.example.fork' }, tmpdir(),
    )
    expect(selected?.DSH_DESKTOP_APP_ID).toBe('com.example.fork')
  })

  it('leaves the fork-only targets on the ambient environment', () => {
    expect(selectDesktopPackagingEnvironment(
      { platform: 'linux' }, { unsigned: true, prepareOnly: false },
      { DSH_DESKTOP_APP_ID: 'com.example.linux' }, tmpdir(),
    )).toBeUndefined()
  })
})
