/**
 * Desktop OEM packaging context.
 *
 * An OEM-hosting repository (one carrying `etc/oem/oem.catalog.json`) selects
 * exactly one deployment binding per build by an explicit OEM domain. The
 * packaging lane resolves that binding, derives the release brand manifest and
 * validates the deployment profile before any compilation or installer step.
 *
 * @module oem-packaging-context
 */

import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import {
  brandManifestPath,
  readBrandManifest,
  validateBrandOemProfile,
  validateBrandSet,
} from './brand-manifest.mjs'

/**
 * Read and parse one JSON file, naming it in every failure.
 * @param {string} path - Absolute JSON path.
 * @param {string} label - Human-readable role used in error messages.
 * @returns {Record<string, any>} Parsed object.
 */
function readJson(path, label) {
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    throw new Error(`desktop package: cannot read ${label} ${path}: ${String(error)}`, { cause: error })
  }
  try {
    const parsed = JSON.parse(text.replace(/^\uFEFF/u, ''))
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error(`${label} ${path} must be a JSON object`)
    }
    return parsed
  } catch (error) {
    throw new Error(`desktop package: invalid ${label} ${path}: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
}

/**
 * Whether this repository hosts OEM deployment bindings.
 * @param {string} root - Repository root.
 * @returns {boolean} True when `etc/oem/oem.catalog.json` exists.
 */
export function oemHostingEnabled(root) {
  return existsSync(join(root, 'etc', 'oem', 'oem.catalog.json'))
}

/**
 * Resolve the release brand one packaging run ships from its explicit OEM domain.
 * @param {{ root: string, env?: NodeJS.ProcessEnv, domain: string }} options - Repository root, environment and requested domain.
 * @returns {{ domain: string, key: string, bindingPath: string, brandKey: string, brandManifest: string, oemProfilePath: string | undefined, anchors: Record<string, string> }} Resolved selection.
 * @throws {Error} when the domain is missing, matches no (or several) release-enabled binding, conflicts with `DSH_BRAND`, or selects a brand without a valid manifest/profile.
 */
export function resolveOemPackagingSelection({ root, env = process.env, domain }) {
  const requested = String(domain ?? '').trim()
  if (requested === '') {
    throw new Error(
      'desktop package: this OEM-hosting repository requires --oem-domain <domain> or SDKWORK_OEM_DOMAIN; '
      + 'the catalog default is never a packaging input',
    )
  }
  const catalogPath = join(root, 'etc', 'oem', 'oem.catalog.json')
  if (!existsSync(catalogPath)) {
    throw new Error(`desktop package: --oem-domain requires the OEM catalog ${catalogPath}`)
  }
  const catalog = readJson(catalogPath, 'OEM catalog')
  const oems = typeof catalog.oems === 'object' && catalog.oems !== null && !Array.isArray(catalog.oems) ? catalog.oems : {}
  const matches = []
  for (const key of Object.keys(oems)) {
    const bindingRelative = oems[key]?.binding
    if (typeof bindingRelative !== 'string' || bindingRelative === '') {
      throw new Error(`desktop package: OEM catalog ${catalogPath} entry ${JSON.stringify(key)} has no binding path`)
    }
    const bindingPath = resolve(root, 'etc', 'oem', bindingRelative)
    const binding = readJson(bindingPath, `OEM binding ${key}`)
    if (binding.key !== key) {
      throw new Error(`desktop package: OEM binding ${bindingPath} declares key ${JSON.stringify(binding.key)} but is catalogued as ${JSON.stringify(key)}`)
    }
    if (String(binding.brand?.primaryDomain ?? '').trim() === requested) {
      matches.push({ key, bindingPath, binding })
    }
  }
  if (matches.length === 0) {
    throw new Error(`desktop package: no OEM binding declares primaryDomain ${JSON.stringify(requested)} in ${catalogPath}`)
  }
  if (matches.length > 1) {
    throw new Error(
      `desktop package: OEM domain ${JSON.stringify(requested)} matches multiple bindings (${matches.map(match => match.key).join(', ')}); `
      + 'each release domain must name one binding',
    )
  }
  const { key, bindingPath, binding } = matches[0]
  if (binding.release?.enabled !== true) {
    throw new Error(`desktop package: OEM binding ${key} (${bindingPath}) is staged (release.enabled is not true) and cannot be packaged`)
  }
  const explicitKey = String(env.DSH_BRAND ?? '').trim()
  if (explicitKey !== '' && explicitKey !== key) {
    throw new Error(
      `desktop package: DSH_BRAND ${JSON.stringify(explicitKey)} conflicts with OEM domain ${JSON.stringify(requested)}, `
      + `which selects binding ${JSON.stringify(key)}`,
    )
  }
  const brandsDirectory = join(root, 'brands')
  if (existsSync(brandsDirectory)) validateBrandSet(brandsDirectory)
  const manifestPath = brandManifestPath({ ...env, DSH_BRAND: key }, brandsDirectory)
  if (!existsSync(manifestPath)) {
    throw new Error(
      `desktop package: OEM domain ${JSON.stringify(requested)} selects binding ${JSON.stringify(key)}, `
      + `which requires the release brand manifest ${manifestPath}`,
    )
  }
  const brand = readBrandManifest(manifestPath)
  if (brand.key !== key) {
    throw new Error(
      `desktop package: brand manifest ${manifestPath} declares key ${JSON.stringify(brand.key)}, `
      + `but OEM domain ${JSON.stringify(requested)} selects binding ${JSON.stringify(key)}`,
    )
  }
  const oemProfilePath = validateBrandOemProfile(brand, manifestPath)
  const anchors = {}
  for (const [surfaceId, surface] of Object.entries(binding.surfaces ?? {})) {
    const appId = surface?.deployApplicationId
    if (typeof appId === 'string' && appId !== '') {
      anchors[`SDKWORK_DEPLOY_APPLICATION_ID_${surfaceId.toUpperCase().replace(/[^A-Z0-9]/gu, '_')}`] = appId
    }
  }
  if (typeof binding.repository?.deployApplicationId === 'string' && binding.repository.deployApplicationId !== '') {
    anchors.SDKWORK_DEPLOY_APPLICATION_ID = binding.repository.deployApplicationId
  }
  return {
    domain: requested,
    key,
    bindingPath,
    brandKey: brand.key,
    brandManifest: manifestPath,
    oemProfilePath,
    anchors,
  }
}

/**
 * Run the standard OEM build-context materializer or its read-only check.
 * @param {{ root: string, domain: string, check?: boolean }} options - Repository root, selected OEM domain and mode.
 * @returns {void}
 * @throws {Error} when the tool is missing or exits non-zero.
 */
export function prepareOemBuildContext({ root, domain, check = false }) {
  const tool = resolve(root, '..', 'sdkwork-specs', 'tools', 'oem-build-context.mjs')
  if (!existsSync(tool)) {
    throw new Error(`desktop package: missing OEM build-context tool ${tool}`)
  }
  const args = [tool, '--root', root, '--oem-domain', domain, ...(check ? ['--check'] : [])]
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' })
  if (result.error !== undefined) throw result.error
  if (result.status !== 0) {
    throw new Error(
      `desktop package: OEM build context ${check ? 'check' : 'materialization'} failed for ${domain} `
      + `(exit ${String(result.status ?? result.signal)})`,
    )
  }
}
