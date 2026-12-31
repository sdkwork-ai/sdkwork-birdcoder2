/**
 * The built-in remote-access integration: `ds-harness-remote` is pinned as the
 * `plugins/ds-harness-remote` git submodule and composed by this bundle, so a
 * shipped build — and the desktop layer patched over it — offers P2P,
 * end-to-end encrypted remote access to this Harness without an installer step.
 *
 * The submodule contents are not edited by this repository, so the assertions
 * below read the artifacts as shipped rather than pinning source text: the row
 * exists and is enabled, the package resolves with both halves declared and
 * present, and the Host bundle still starts from the injections the row
 * declares. This bundle's row is the only mount — the package's own
 * `dsh.bundle.patch` stays out of every profile's bundle list — so a lost row,
 * a renamed package, or a pin whose manifest no longer exports the two
 * artifacts has to fail here instead of at boot.
 *
 * Unlike `dsh-better-sidebar`, this plugin commits the artifacts it loads
 * (`.gitignore` excludes `dist/` and re-includes exactly `index.js` and
 * `client.github.js`), so an upgrade is a pin bump carrying upstream's own
 * build rather than a rebuild in this checkout.
 * `scripts/verify-ds-harness-remote.mjs` additionally holds the pin to this
 * harness version; this spec covers the composition half.
 */

import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parseEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import { evaluate, isJsExpr, type EntryOptions } from '@deepseek-ai/cordis-plugin-loader'

/** Loader row id and npm name of the built-in remote-access plugin. */
const ROW_ID = 'ds-harness-remote'
const PACKAGE_NAME = 'ds-harness-remote'

/** Host services the plugin's own Host half reads directly. */
const HOST_REQUIRED_INJECTIONS = ['webServer'] as const

/** Services the composed row must wait for before it evaluates or serves. */
const ROW_REQUIRED_INJECTIONS = ['webServer', 'oem'] as const

/** The two committed artifacts the runtime imports. */
const HOST_ARTIFACT = './packages/plugin/dist/index.js'
const CLIENT_ARTIFACT = './packages/plugin/dist/client.github.js'

const patchPath = fileURLToPath(new URL('../cordis.patch.yml', import.meta.url))
/** The desktop override layers a shipped desktop build applies over this bundle. */
const desktopLayerPaths = [
  fileURLToPath(new URL('../../sdkwork-desktop-app/cordis.patch.yml', import.meta.url)),
  fileURLToPath(new URL('../../../../apps/desktop-host/config/desktop.cordis.patch.yml', import.meta.url)),
]
const require = createRequire(import.meta.url)

/**
 * Every row a patch list inserts or addresses, in composition order.
 * @param path - the patch file; defaults to this bundle's own patch.
 * @returns the addressed rows.
 */
function rows(path: string = patchPath): EntryOptions[] {
  const parsed = parseEntryYaml(readFileSync(path, 'utf8')) as
    | ({ insert?: EntryOptions[] } & EntryOptions)[]
    | undefined
  return (parsed ?? []).flatMap(patch => patch.insert === undefined ? [patch] : patch.insert)
}

/** The linked package's root, or undefined when it does not resolve. */
function packageRoot(): string | undefined {
  try {
    return dirname(require.resolve(`${PACKAGE_NAME}/package.json`))
  } catch {
    return undefined
  }
}

/** Read one artifact of the linked package. */
function artifact(root: string, relative: string): string {
  return readFileSync(join(root, relative), 'utf8')
}

/**
 * The file an `exports` map entry names. This package declares its entries in
 * condition-map form (`{ types, import, default }`), where other submodules
 * declare a bare string, so both shapes resolve to the shipped artifact here.
 * @param value - one `exports` entry.
 * @returns the artifact path, or undefined when the entry names no file.
 */
function exportTarget(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (typeof value !== 'object' || value === null) return undefined
  const conditions = value as Record<string, unknown>
  for (const condition of ['default', 'import', 'node'] as const) {
    const target = conditions[condition]
    if (typeof target === 'string') return target
  }
  return undefined
}

/**
 * The Host artifact an `exports` entry finally loads. The root package's `.`
 * export is a one-line re-export shim (`index.js`) forwarding to the committed
 * bundle, so the chain is followed rather than assuming the first hop.
 * @param root - the package root.
 * @param entry - the path the exports map names.
 * @returns the artifact the loader really imports.
 */
function resolveReexportChain(root: string, entry: string): string {
  let current = entry
  for (let hop = 0; hop < 4; hop += 1) {
    const forwarded = /^export\s+\*\s+from\s+'(\.[^']+)'$/.exec(artifact(root, current).trim())
    if (forwarded === null) return current
    current = forwarded[1]!
  }
  return current
}

/**
 * Whether the Host bundle is the plugin's own entry rather than a stub or an
 * unrelated build. The plugin exports `name` but deliberately declares NO
 * `inject`: its Host half acquires `webServer` through the optional-service
 * read at runtime (`safeGetService(ctx, "webServer")`) instead of gating
 * activation on it, which is why the row's `inject` is declared by this
 * repository's patch and asserted separately.
 * @param source - the shipped Host bundle.
 * @returns one violation message per missing contract element.
 */
function hostContractViolations(source: string): string[] {
  const found: string[] = []
  // The loader mounts this bundle by name, so the exported id has to match the
  // row's `name`; a bundle exporting a different id fails to resolve.
  if (!/export\s*\{[^}]*\bname\b[^}]*\}/.test(source)) {
    found.push(`${PACKAGE_NAME} host half exports no name`)
  }
  if (!source.includes(`'${PACKAGE_NAME}'`) && !source.includes(`"${PACKAGE_NAME}"`)) {
    found.push(`${PACKAGE_NAME} host half carries no ${PACKAGE_NAME} bundle id`)
  }
  // The webserver is how the Host half publishes everything it offers a remote
  // client, so a build that stopped naming it would leave the row active while
  // serving nothing.
  for (const service of HOST_REQUIRED_INJECTIONS) {
    if (!source.includes(`"${service}"`) && !source.includes(`'${service}'`)) {
      found.push(`${PACKAGE_NAME} host half never reads ${service}`)
    }
  }
  return found
}

/**
 * Every way the composed remote-access integration can be incomplete.
 * @param row - the composed Loader row, or undefined when the patch lost it.
 * @param manifest - the linked package manifest, or undefined when unresolved.
 * @param present - the shipped halves, with their source when readable.
 * @returns one message per violation, empty when the integration is complete.
 */
function violations(
  row: EntryOptions | undefined,
  manifest: Record<string, unknown> | undefined,
  present: { path: string; exists: boolean; source?: string }[],
): string[] {
  const found: string[] = []
  if (row === undefined) found.push(`the web patch declares no ${ROW_ID} row`)
  else {
    if (row.name !== PACKAGE_NAME) found.push(`${ROW_ID} names ${row.name}, not ${PACKAGE_NAME}`)
    if (row.disabled !== undefined) found.push(`${ROW_ID} is not enabled by default`)
    // Injection is a declaration: a row that stopped declaring these services
    // would evaluate its OEM origin or attach its routes before they exist.
    const injected = Array.isArray(row.inject) ? (row.inject as string[]) : []
    for (const service of ROW_REQUIRED_INJECTIONS) {
      if (!injected.includes(service)) found.push(`${ROW_ID} does not inject ${service}`)
    }
  }
  if (manifest === undefined) {
    found.push(`${PACKAGE_NAME} does not resolve from this bundle (is the plugins/ds-harness-remote submodule checked out?)`)
    return found
  }
  const dsh = typeof manifest.dsh === 'object' && manifest.dsh !== null
    ? manifest.dsh as { client?: { platform?: unknown }; bundle?: { patch?: unknown } }
    : undefined
  if (dsh?.client?.platform !== 'web') found.push(`${PACKAGE_NAME} declares no dsh.client web half`)
  // The package ships its own bundle patch, and this bundle deliberately does
  // not list it: one row, one mount. A patch that disappeared upstream would
  // mean the package changed its own composition story, which is worth failing
  // on rather than discovering as a second, silently different mount.
  if (dsh?.bundle?.patch === undefined) found.push(`${PACKAGE_NAME} declares no dsh.bundle.patch`)
  for (const entry of present) {
    if (!entry.exists) {
      found.push(`${PACKAGE_NAME} is missing its built ${entry.path}`)
      continue
    }
    if (entry.source === undefined) continue
    // The committed Host bundle is one file bundling the whole host half, so
    // its own entry contract is the only thing worth reading out of it here.
    if (entry.path.endsWith('index.js')) found.push(...hostContractViolations(entry.source))
  }
  return found
}

/** Resolve the linked package manifest and both entry artifacts as the row sees them. */
function inspect(): { manifest: Record<string, unknown> | undefined; present: { path: string; exists: boolean; source?: string }[] } {
  const root = packageRoot()
  if (root === undefined) return { manifest: undefined, present: [] }
  const manifest = JSON.parse(artifact(root, 'package.json')) as Record<string, unknown>
  const exportsField = manifest.exports as Record<string, unknown> | undefined
  const hostEntry = exportTarget(exportsField?.['.'])
  const relative = [
    ...(hostEntry === undefined ? [] : [resolveReexportChain(root, hostEntry)]),
    ...([exportTarget(exportsField?.['./client'])]
      .filter((value): value is string => value !== undefined)),
  ]
  return {
    manifest,
    present: relative.map((value) => {
      const exists = existsSync(join(root, value))
      return exists ? { path: value, exists, source: artifact(root, value) } : { path: value, exists }
    }),
  }
}

describe('built-in remote access', () => {
  it('composes ds-harness-remote by default from the linked submodule', () => {
    const { manifest, present } = inspect()
    expect(violations(rows().find(row => row.id === ROW_ID), manifest, present)).toEqual([])
    // Both halves must be the committed artifacts: this repository runs the
    // plugin's own build rather than rebuilding it here.
    expect(present.map(entry => entry.path)).toEqual([HOST_ARTIFACT, CLIENT_ARTIFACT])
  })

  it('ships the Host bundle its own entry contract describes', () => {
    const { present } = inspect()
    const host = present.find(entry => entry.path === HOST_ARTIFACT)
    if (host?.source === undefined) throw new Error('the Host bundle is not readable')
    expect(hostContractViolations(host.source)).toEqual([])
  })

  it('rejects each way the integration can be incomplete', () => {
    const { manifest, present } = inspect()
    const row = rows().find(candidate => candidate.id === ROW_ID)
    if (row === undefined || manifest === undefined) throw new Error('the integration is already incomplete')

    expect(violations(undefined, manifest, present)).toEqual([`the web patch declares no ${ROW_ID} row`])
    expect(violations({ ...row, name: '@deepseek-ai/dsh-client-ui-theme' }, manifest, present))
      .toEqual([`${ROW_ID} names @deepseek-ai/dsh-client-ui-theme, not ${PACKAGE_NAME}`])
    expect(violations({ ...row, disabled: true }, manifest, present))
      .toEqual([`${ROW_ID} is not enabled by default`])
    expect(violations({ ...row, inject: [] }, manifest, present))
      .toEqual([
        `${ROW_ID} does not inject webServer`,
        `${ROW_ID} does not inject oem`,
      ])
    expect(violations(row, undefined, present))
      .toEqual([`${PACKAGE_NAME} does not resolve from this bundle (is the plugins/ds-harness-remote submodule checked out?)`])
    expect(violations(row, { ...manifest, dsh: {} }, present))
      .toEqual([`${PACKAGE_NAME} declares no dsh.client web half`, `${PACKAGE_NAME} declares no dsh.bundle.patch`])
    expect(violations(row, manifest, present.map(entry => ({ ...entry, exists: false }))))
      .toEqual(present.map(entry => `${PACKAGE_NAME} is missing its built ${entry.path}`))
    expect(violations(row, manifest, present.map(entry => (
      entry.path.endsWith('index.js') ? { ...entry, source: 'export function apply() {}' } : entry
    ))))
      .toEqual([
        `${PACKAGE_NAME} host half exports no name`,
        `${PACKAGE_NAME} host half carries no ${PACKAGE_NAME} bundle id`,
        `${PACKAGE_NAME} host half never reads webServer`,
      ])
    // A Host bundle that stopped naming the webserver never reaches the routes
    // the remote clients call, while the row still reports itself active.
    expect(
      hostContractViolations(`export { name }\n"${PACKAGE_NAME}"`),
    ).toEqual([`${PACKAGE_NAME} host half never reads webServer`])
  })

  it('stays enabled under every desktop layer a shipped build applies', () => {
    // The desktop profile composes this bundle and patches over it, so the row
    // arrives in a desktop build with no second declaration. What could still
    // take remote access away is an override layer disabling it by id; neither
    // the desktop bundle patch nor the desktop host's own override does.
    for (const layer of desktopLayerPaths) {
      if (!existsSync(layer)) continue
      const addressed = rows(layer).find(candidate => candidate.id === ROW_ID)
      expect(
        addressed === undefined || addressed.disabled === undefined,
        `${ROW_ID} is disabled by ${layer}`,
      ).toBe(true)
      // A layer that re-points the row at another package is the other way to
      // lose remote access without saying "disabled".
      if (addressed !== undefined) expect(addressed.name).toBe(PACKAGE_NAME)
    }
  })

  it('routes Remote Server and platform links through the selected OEM profile', () => {
    const row = rows().find(candidate => candidate.id === ROW_ID)
    const config = row?.config
    if (typeof config !== 'object' || config === null || Array.isArray(config)) {
      throw new TypeError('the ds-harness-remote row must carry a config object')
    }
    const fields = config as Record<string, unknown>
    const serverUrl = fields.serverUrl
    const platformUrl = fields.platformUrl
    const httpServerAllowlist = fields.httpServerAllowlist
    if (!isJsExpr(serverUrl) || !isJsExpr(platformUrl) || !isJsExpr(httpServerAllowlist)) {
      throw new Error('the ds-harness-remote row must resolve its OEM origins with !!js expressions')
    }

    const evaluateRow = (expression: typeof serverUrl, oem: {
      environment: string
      sdkwork: { iamBaseUrl: string; iamAuthorizeBaseUrl: string }
    }): unknown => evaluate({ oem }, expression.__jsExpr)

    const birdcoder = {
      environment: 'production',
      sdkwork: { iamBaseUrl: 'https://api.birdcoder.com', iamAuthorizeBaseUrl: 'https://platform.birdcoder.com' },
    }
    expect(evaluateRow(serverUrl, birdcoder))
      .toBe('https://api.birdcoder.com')
    expect(evaluateRow(platformUrl, birdcoder))
      .toBe('https://platform.birdcoder.com')
    expect(evaluateRow(httpServerAllowlist, birdcoder)).toEqual([])

    const aidaxuesheng = {
      environment: 'production',
      sdkwork: { iamBaseUrl: 'https://api.aidaxuesheng.com', iamAuthorizeBaseUrl: 'https://platform.aidaxuesheng.com' },
    }
    expect(evaluateRow(serverUrl, aidaxuesheng))
      .toBe('https://api.aidaxuesheng.com')
    expect(evaluateRow(platformUrl, aidaxuesheng))
      .toBe('https://platform.aidaxuesheng.com')
    expect(evaluateRow(httpServerAllowlist, aidaxuesheng)).toEqual([])

    const aidaxueshengDevelopment = {
      environment: 'development',
      sdkwork: {
        iamBaseUrl: 'http://api-dev.aidaxuesheng.com',
        iamAuthorizeBaseUrl: 'http://platform-dev.aidaxuesheng.com',
      },
    }
    expect(evaluateRow(serverUrl, aidaxueshengDevelopment))
      .toBe('http://api-dev.aidaxuesheng.com')
    expect(evaluateRow(platformUrl, aidaxueshengDevelopment))
      .toBe('http://platform-dev.aidaxuesheng.com')
    expect(evaluateRow(httpServerAllowlist, aidaxueshengDevelopment))
      .toEqual(['api-dev.aidaxuesheng.com', 'platform-dev.aidaxuesheng.com'])
  })
})
