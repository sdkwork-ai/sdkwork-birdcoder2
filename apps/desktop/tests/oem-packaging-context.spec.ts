import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  oemHostingEnabled,
  prepareOemBuildContext,
  resolveOemPackagingSelection,
} from '../scripts/oem-packaging-context.mjs'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const BRAND = {
  schemaVersion: 1,
  key: 'acme',
  displayName: 'Acme Harness',
  companyName: 'Acme',
  releaseRepository: 'acme/harness',
  home: { dirName: '.acme' },
  desktop: {
    appId: 'com.acme.harness',
    productName: 'Acme Harness',
    executableName: 'acme',
    protocol: 'acme',
    commandName: 'acme',
    registryKey: 'Acme',
    updaterCacheDirName: 'acme-updater',
    artifactPrefix: 'Acme-Harness',
    webPort: 20400,
  },
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, JSON.stringify(value))
}

interface WorkspaceOptions {
  staged?: boolean
  manifest?: Record<string, unknown> | null
  profile?: Record<string, unknown> | null
  bindingKey?: string
  domain?: string
}

function createWorkspace(options: WorkspaceOptions = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-oem-packaging-'))
  roots.push(root)
  writeJson(join(root, 'etc', 'oem', 'oem.catalog.json'), {
    schemaVersion: 1,
    oems: { [options.bindingKey ?? 'acme']: { binding: `${options.bindingKey ?? 'acme'}/oem.json` } },
  })
  writeJson(join(root, 'etc', 'oem', options.bindingKey ?? 'acme', 'oem.json'), {
    schemaVersion: 1,
    key: options.bindingKey ?? 'acme',
    brand: { primaryDomain: options.domain ?? 'acme.example' },
    release: { enabled: options.staged === true ? false : true },
  })
  if (options.manifest !== null) {
    writeJson(join(root, 'brands', 'acme.json'), options.manifest ?? BRAND)
  }
  const profile = options.profile === undefined
    ? { brand: { name: 'Acme Harness' }, sdkwork: { iamClientId: 'acme', iamRedirectUri: 'acme://auth/callback' } }
    : options.profile
  if (profile !== null) writeJson(join(root, 'brands', 'acme.oem.json'), profile)
  return root
}

describe('desktop OEM packaging context', () => {
  it('detects whether the repository hosts OEM bindings', () => {
    const root = createWorkspace()
    expect(oemHostingEnabled(root)).toBe(true)
    expect(oemHostingEnabled(join(root, 'brands'))).toBe(false)
  })

  it('selects a release-enabled binding and brand from an explicit OEM domain', () => {
    const root = createWorkspace()
    const selection = resolveOemPackagingSelection({ root, env: {}, domain: 'acme.example' })
    expect(selection).toMatchObject({
      domain: 'acme.example',
      key: 'acme',
      brandKey: 'acme',
      brandManifest: join(root, 'brands', 'acme.json'),
      oemProfilePath: join(root, 'brands', 'acme.oem.json'),
    })
    expect(selection.bindingPath).toBe(join(root, 'etc', 'oem', 'acme', 'oem.json'))
  })

  it('requires an explicit domain instead of falling back to the catalog default', () => {
    const root = createWorkspace()
    expect(() => resolveOemPackagingSelection({ root, env: {}, domain: '' })).toThrow(/--oem-domain/u)
    expect(() => resolveOemPackagingSelection({ root, env: {}, domain: 'unknown.example' })).toThrow(/no OEM binding/u)
  })

  it('rejects staged bindings and conflicting brand selections', () => {
    const staged = createWorkspace({ staged: true })
    expect(() => resolveOemPackagingSelection({ root: staged, env: {}, domain: 'acme.example' })).toThrow(/staged/u)
    const root = createWorkspace()
    expect(() => resolveOemPackagingSelection({ root, env: { DSH_BRAND: 'birdcoder' }, domain: 'acme.example' })).toThrow(/conflicts/u)
  })

  it('requires the selected brand manifest and a matching deployment profile', () => {
    const missingManifest = createWorkspace({ manifest: null })
    expect(() => resolveOemPackagingSelection({ root: missingManifest, env: {}, domain: 'acme.example' })).toThrow(/requires the release brand manifest/u)
    const missingProfile = createWorkspace({ profile: null })
    expect(() => resolveOemPackagingSelection({ root: missingProfile, env: {}, domain: 'acme.example' })).toThrow(/deployment profile/u)
    const wrongProfile = createWorkspace({ profile: { brand: { name: 'Other' } } })
    expect(() => resolveOemPackagingSelection({ root: wrongProfile, env: {}, domain: 'acme.example' })).toThrow(/brand\.name/u)
    const wrongScheme = createWorkspace({ profile: { brand: { name: 'Acme Harness' }, sdkwork: { iamRedirectUri: 'other://callback' } } })
    expect(() => resolveOemPackagingSelection({ root: wrongScheme, env: {}, domain: 'acme.example' })).toThrow(/iamRedirectUri/u)
    const wrongKey = createWorkspace({ bindingKey: 'acme', manifest: { ...BRAND, key: 'birdcoder' } })
    expect(() => resolveOemPackagingSelection({ root: wrongKey, env: {}, domain: 'acme.example' })).toThrow(/selects binding/u)
  })

  it('refuses a brand set whose installed identities or port blocks collide', () => {
    const root = createWorkspace()
    // A second manifest claiming the same port block and home as acme.
    writeJson(join(root, 'brands', 'other.json'), {
      ...BRAND,
      key: 'other',
      displayName: 'Other Harness',
      releaseRepository: 'other/harness',
      desktop: { ...BRAND.desktop, appId: 'com.other.harness', protocol: 'other', commandName: 'other', executableName: 'other' },
    })
    expect(() => resolveOemPackagingSelection({ root, env: {}, domain: 'acme.example' }))
      .toThrow(/collide/u)
  })

  it('resolves every release-enabled binding in the repository catalog', () => {
    const repositoryRoot = join(import.meta.dirname, '..', '..', '..')
    for (const [domain, key] of [['birdcoder.com', 'birdcoder'], ['aidaxuesheng.com', 'aidaxuesheng']] as const) {
      const selection = resolveOemPackagingSelection({ root: repositoryRoot, env: {}, domain })
      expect(selection).toMatchObject({ domain, key, brandKey: key })
    }
  })

  it('reports a missing OEM build-context tool before writing anything', () => {
    const root = createWorkspace()
    expect(() => prepareOemBuildContext({ root, domain: 'acme.example', check: true })).toThrow(/missing OEM build-context tool/u)
  })
})
