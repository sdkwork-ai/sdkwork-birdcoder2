/**
 * The brand manifest is the single source of every identity two installed
 * applications must not share: home directory, product name, scheme, command,
 * updater cache and artifact spelling.
 */

import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import {
  BRAND_DIRECTORY,
  BRAND_PORT_BLOCK,
  brandIdentityCollisions,
  brandManifestPath,
  brandPortCollisions,
  brandSetCollisions,
  EMBEDDED_SHIPPED_MANIFEST,
  parseBrandManifest,
  readBrandManifest,
  resolveBrand,
  shippedBrand,
  validateBrandSet,
} from '../scripts/brand-manifest.mjs'

/** One minimal, valid manifest; individual tests override single fields. */
const ACME = Object.freeze({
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
})

/** @returns a fresh deep copy of {@link ACME}. */
function acme(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(ACME)) as Record<string, unknown>
}

/** @returns a temporary directory removed when the test finishes. */
function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-brand-'))
  onTestFinished(() => { rmSync(directory, { recursive: true, force: true }) })
  return directory
}

it('ships the BirdCoder brand the fork builds today', () => {
  const brand = shippedBrand()
  expect(brand.key).toBe('birdcoder')
  expect(brand.releaseRepository).toBe('sdkwork-ai/sdkwork-birdcoder2')
  expect(brand.home).toEqual({ dirName: '.birdcoder' })
  expect(brand.desktop).toEqual({
    appId: 'com.sdkwork.birdcoder',
    productName: 'BirdCoder',
    executableName: 'birdcoder',
    protocol: 'birdcoder',
    commandName: 'birdcoder',
    registryKey: 'BirdCoder',
    updaterCacheDirName: 'birdcoder-updater',
    artifactPrefix: 'BirdCoder',
    webPort: 19387,
    // The shipped brand resolves its update facts from the fork's Deployments
    // deployment, so an installed client is corrected by publishing a target
    // rather than by shipping another release.
    updateProductKey: 'birdcoder-desktop',
    updateConfigUrl: 'https://api.birdcoder.com/app/v3/api/updates/config',
    updateAllowedHosts: ['api.birdcoder.com', 'download.deepseek.com'],
  })
  expect(readBrandManifest(join(BRAND_DIRECTORY, 'birdcoder.json'))).toEqual(brand)
  // The embedded fallback packaged shells use without a checkout must track the file.
  expect(parseBrandManifest(EMBEDDED_SHIPPED_MANIFEST, 'embedded')).toEqual(brand)
})

it('ships the OEM brands with disjoint installed identities and port blocks', () => {
  const brands = validateBrandSet(BRAND_DIRECTORY)
  expect(brands.map(brand => brand.key)).toEqual(['aidaxuesheng', 'birdcoder'])
  expect(brandSetCollisions(brands)).toEqual([])
  expect(brands.map(brand => brand.desktop.webPort)).toEqual([19400, 19387])
  for (const brand of brands) {
    const portBlock = Array.from({ length: BRAND_PORT_BLOCK }, (_, offset) => brand.desktop.webPort + offset)
    expect(portBlock).toHaveLength(BRAND_PORT_BLOCK)
  }
  const aidaxuesheng = readBrandManifest(join(BRAND_DIRECTORY, 'aidaxuesheng.json'))
  expect(aidaxuesheng).toMatchObject({
    key: 'aidaxuesheng',
    displayName: '爱大学生',
    home: { dirName: '.aidaxuesheng' },
    desktop: { appId: 'com.aidaxuesheng.app', protocol: 'aidaxuesheng', webPort: 19400 },
  })
})

it('rejects brands that share an installed identity or overlap port blocks', () => {
  const shipped = shippedBrand()
  const moved = (key: string, webPort: number, desktop: Record<string, unknown> = {}): typeof shipped => ({
    ...shipped,
    key,
    displayName: `Brand ${key}`,
    companyName: `Brand ${key}`,
    releaseRepository: `acme/${key}`,
    home: { dirName: `.${key}` },
    desktop: {
      ...shipped.desktop,
      appId: `com.acme.${key}`,
      productName: `Brand ${key}`,
      executableName: key,
      protocol: key,
      commandName: key,
      registryKey: `Brand${key}`,
      updaterCacheDirName: `${key}-updater`,
      artifactPrefix: `Brand-${key}`,
      webPort,
      ...desktop,
    },
  })
  expect(brandSetCollisions([moved('alpha', 20400), moved('beta', 20400 + BRAND_PORT_BLOCK)])).toEqual([])
  expect(brandPortCollisions([shipped, moved('overlap', shipped.desktop.webPort + 3)])).toHaveLength(1)
  expect(brandPortCollisions([shipped, moved('adjacent', shipped.desktop.webPort + BRAND_PORT_BLOCK)])).toEqual([])
  expect(brandIdentityCollisions([shipped, moved('distinct', 20500)])).toEqual([])
  const sameHome = { ...moved('distinct', 20500), home: { dirName: shipped.home.dirName } }
  expect(brandIdentityCollisions([shipped, sameHome])[0]).toContain('home.dirName')
  const sameProtocol = moved('same-protocol', 20500, { protocol: shipped.desktop.protocol })
  expect(brandIdentityCollisions([shipped, sameProtocol])[0]).toContain('desktop.protocol')
  const sameRepository = { ...moved('same-repo', 20500), releaseRepository: shipped.releaseRepository ?? 'acme/same-repo' }
  expect(brandIdentityCollisions([shipped, sameRepository])[0]).toContain('releaseRepository')
})

it('keeps the shipped brand readable without a checkout brands directory', async () => {
  const root = temporaryDirectory()
  const scripts = join(root, 'apps', 'desktop', 'scripts')
  mkdirSync(scripts, { recursive: true })
  const copy = join(scripts, 'brand-manifest.mjs')
  copyFileSync(fileURLToPath(new URL('../scripts/brand-manifest.mjs', import.meta.url)), copy)
  // Nothing exists at `<root>/brands/`, matching an installed application.
  const isolated = await import(pathToFileURL(copy).href) as typeof import('../scripts/brand-manifest.mjs')
  expect(isolated.shippedBrand().key).toBe('birdcoder')
  expect(isolated.shippedBrand().desktop).toEqual(shippedBrand().desktop)
})

it('writes the selected manifest where legacy packaged shells look for it', async () => {
  const { writeLegacyBrandManifest } = await import('../scripts/electron-builder-config.mjs')
  const root = temporaryDirectory()
  const resources = join(root, 'resources')
  mkdirSync(resources)
  const manifest = join(root, 'acme.json')
  writeFileSync(manifest, JSON.stringify(ACME))
  writeLegacyBrandManifest(resources, manifest, 'acme')
  const expected = JSON.stringify(ACME)
  // Old shells default to the birdcoder key; an OEM build also gets its own key file.
  expect(readFileSync(join(root, 'brands', 'birdcoder.json'), 'utf8')).toBe(expected)
  expect(readFileSync(join(root, 'brands', 'acme.json'), 'utf8')).toBe(expected)
})

it('accepts a second brand with its own home and desktop identity', () => {
  const brand = parseBrandManifest(acme(), 'acme.json')
  expect(brand.home.dirName).toBe('.acme')
  expect(brand.desktop.productName).toBe('Acme Harness')
  expect(Object.isFrozen(brand)).toBe(true)
  expect(Object.isFrozen(brand.home)).toBe(true)
})

it('selects one manifest by key, by explicit path, and by default', () => {
  const directory = temporaryDirectory()
  writeFileSync(join(directory, 'acme.json'), JSON.stringify(ACME))
  const explicit = join(directory, 'acme.json')

  expect(resolveBrand({ DSH_BRAND: 'acme' }, directory).key).toBe('acme')
  expect(resolveBrand({ DSH_BRAND_CONFIG: explicit }).key).toBe('acme')
  expect(resolveBrand({}).key).toBe('birdcoder')
  expect(brandManifestPath({}, directory)).toBe(join(directory, 'birdcoder.json'))
  // A blank selection is the shipped brand, never the working directory.
  expect(resolveBrand({ DSH_BRAND: '  ' }).key).toBe('birdcoder')
})

it('rejects an identity that belongs to the upstream application', () => {
  const cases: Array<[string, (manifest: Record<string, unknown>) => void]> = [
    ['home.dirName', (manifest) => { (manifest.home as Record<string, unknown>).dirName = '.dsh' }],
    ['desktop.productName', (manifest) => { (manifest.desktop as Record<string, unknown>).productName = 'DeepSeek Harness' }],
    ['desktop.protocol', (manifest) => { (manifest.desktop as Record<string, unknown>).protocol = 'dsh' }],
    ['desktop.commandName', (manifest) => { (manifest.desktop as Record<string, unknown>).commandName = 'dsh' }],
    ['desktop.appId', (manifest) => { (manifest.desktop as Record<string, unknown>).appId = 'com.deepseek.harness' }],
  ]
  for (const [field, corrupt] of cases) {
    const manifest = acme()
    corrupt(manifest)
    expect(() => parseBrandManifest(manifest), field).toThrow(new RegExp(field.replace('.', '\\.'), 'u'))
  }
})

it('rejects malformed fields instead of falling back', () => {
  const bad: Array<[string, (manifest: Record<string, unknown>) => void]> = [
    ['schemaVersion', (manifest) => { manifest.schemaVersion = 2 }],
    ['key', (manifest) => { manifest.key = 'Acme' }],
    ['home.dirName', (manifest) => { (manifest.home as Record<string, unknown>).dirName = 'acme' }],
    ['home.dirName', (manifest) => { (manifest.home as Record<string, unknown>).dirName = '.ACME' }],
    ['desktop.appId', (manifest) => { (manifest.desktop as Record<string, unknown>).appId = 'acme' }],
    ['desktop.protocol', (manifest) => { (manifest.desktop as Record<string, unknown>).protocol = 'Acme Scheme' }],
    ['desktop.productName', (manifest) => { (manifest.desktop as Record<string, unknown>).productName = 'Acme/Harness' }],
    ['desktop.webPort', (manifest) => { (manifest.desktop as Record<string, unknown>).webPort = 80 }],
    ['desktop.webPort', (manifest) => { (manifest.desktop as Record<string, unknown>).webPort = 65530 }],
    ['desktop.webPort', (manifest) => { delete (manifest.desktop as Record<string, unknown>).webPort }],
    ['displayName', (manifest) => { manifest.displayName = 'Acme\u0000' }],
    ['releaseRepository', (manifest) => { manifest.releaseRepository = 'not-a-repository' }],
    ['desktop', (manifest) => { delete manifest.desktop }],
  ]
  for (const [field, corrupt] of bad) {
    const manifest = acme()
    corrupt(manifest)
    expect(() => parseBrandManifest(manifest), field).toThrow(/brand:/u)
  }
})

it('ignores a home key the schema no longer reads', () => {
  const manifest = acme()
  const home = manifest.home as Record<string, unknown>
  home.adoptLegacyDshHome = true
  expect(parseBrandManifest(manifest).home).toEqual({ dirName: '.acme' })
})

it('packages a second brand with its own identity and ships its manifest and deployment profile', async () => {
  const directory = temporaryDirectory()
  const manifest = join(directory, 'acme.json')
  const profile = join(directory, 'acme.oem.json')
  writeFileSync(manifest, JSON.stringify(ACME))
  writeFileSync(profile, JSON.stringify({
    brand: { name: 'Acme Harness' },
    sdkwork: { iamClientId: 'acme', iamRedirectUri: 'acme://auth/callback' },
  }))
  const { createElectronBuilderConfig } = await import('../scripts/electron-builder-config.mjs')
  const config = createElectronBuilderConfig({
    DSH_BRAND_CONFIG: manifest,
    DSH_DESKTOP_APP_ID: 'com.acme.harness',
    DSH_DESKTOP_UNSIGNED: '1',
    DSH_DESKTOP_MANDATORY_UPDATE_TEST_ORIGIN: 'https://policy.example.com',
    DSH_DESKTOP_MANDATORY_UPDATE_CONFIG: JSON.stringify({ allowedAuthOrigins: ['https://login.example.com'] }),
  }, 'win32', 'x64')

  expect(config.productName).toBe('Acme Harness')
  expect(config.executableName).toBe('acme')
  expect(config.protocols).toEqual([{ name: 'Acme Harness', schemes: ['acme', 'com.acme.harness'] }])
  expect(config.artifactName).toContain('Acme-Harness-')
  expect(config.publish).toEqual([{ provider: 'github', owner: 'acme', repo: 'harness' }])
  expect(config.deb.packageName).toBe('acme')
  expect(config.rpm.packageName).toBe('acme')
  expect(config.mac.extendInfo.NSMicrophoneUsageDescription).toContain('Acme Harness')
  // Electron names the application after the packaged manifest, which electron-builder fills from extraMetadata.
  expect(config.extraMetadata.productName).toBe('Acme Harness')
  expect(config.extraMetadata.dshDesktopAppId).toBe('com.acme.harness')
  // The shell reads these files at start to resolve its brand home and deployment profile.
  expect(config.extraResources).toContainEqual({ from: manifest, to: 'brand.json' })
  expect(config.extraResources).toContainEqual({ from: profile, to: 'oem.json' })
})

it('refuses a non-shipped brand without a matching deployment profile or release repository', async () => {
  const directory = temporaryDirectory()
  const manifest = join(directory, 'acme.json')
  writeFileSync(manifest, JSON.stringify(ACME))
  const { createElectronBuilderConfig } = await import('../scripts/electron-builder-config.mjs')
  expect(() => createElectronBuilderConfig({
    DSH_BRAND_CONFIG: manifest,
    DSH_DESKTOP_UNSIGNED: '1',
    DSH_DESKTOP_MANDATORY_UPDATE_TEST_ORIGIN: 'https://policy.example.com',
    DSH_DESKTOP_MANDATORY_UPDATE_CONFIG: JSON.stringify({ allowedAuthOrigins: ['https://login.example.com'] }),
  }, 'win32', 'x64')).toThrow(/acme\.oem\.json/u)

  writeFileSync(join(directory, 'acme.oem.json'), JSON.stringify({ brand: { name: 'Other Product' } }))
  expect(() => createElectronBuilderConfig({
    DSH_BRAND_CONFIG: manifest,
    DSH_DESKTOP_UNSIGNED: '1',
    DSH_DESKTOP_MANDATORY_UPDATE_TEST_ORIGIN: 'https://policy.example.com',
    DSH_DESKTOP_MANDATORY_UPDATE_CONFIG: JSON.stringify({ allowedAuthOrigins: ['https://login.example.com'] }),
  }, 'win32', 'x64')).toThrow(/brand\.name/u)

  writeFileSync(join(directory, 'acme.oem.json'), JSON.stringify({ brand: { name: 'Acme Harness' } }))
  const withoutRepository = acme()
  delete withoutRepository.releaseRepository
  writeFileSync(manifest, JSON.stringify(withoutRepository))
  expect(() => createElectronBuilderConfig({
    DSH_BRAND_CONFIG: manifest,
    DSH_DESKTOP_UNSIGNED: '1',
    DSH_DESKTOP_MANDATORY_UPDATE_TEST_ORIGIN: 'https://policy.example.com',
    DSH_DESKTOP_MANDATORY_UPDATE_CONFIG: JSON.stringify({ allowedAuthOrigins: ['https://login.example.com'] }),
  }, 'win32', 'x64')).toThrow(/releaseRepository/u)

  writeFileSync(manifest, JSON.stringify(ACME))
  expect(() => createElectronBuilderConfig({
    DSH_BRAND_CONFIG: manifest,
    DSH_DESKTOP_UNSIGNED: '1',
    GITHUB_REPOSITORY: 'other/repository',
    DSH_DESKTOP_MANDATORY_UPDATE_TEST_ORIGIN: 'https://policy.example.com',
    DSH_DESKTOP_MANDATORY_UPDATE_CONFIG: JSON.stringify({ allowedAuthOrigins: ['https://login.example.com'] }),
  }, 'win32', 'x64')).toThrow(/GITHUB_REPOSITORY/u)

  expect(() => createElectronBuilderConfig({
    DSH_BRAND_CONFIG: manifest,
    DSH_DESKTOP_APP_ID: 'com.other.installer',
    DSH_DESKTOP_UNSIGNED: '1',
    DSH_DESKTOP_MANDATORY_UPDATE_TEST_ORIGIN: 'https://policy.example.com',
    DSH_DESKTOP_MANDATORY_UPDATE_CONFIG: JSON.stringify({ allowedAuthOrigins: ['https://login.example.com'] }),
  }, 'win32', 'x64')).toThrow(/DSH_DESKTOP_APP_ID/u)
})
