/**
 * The built-in MCP connector integration: the first-party SDKWork MCP connector
 * lives in this repository at `plugins/sdkwork-mcp-connector` (vendored modules
 * under `src/`, shipped halves generated into `lib/`) and is composed by this
 * bundle, so a shipped build — and the desktop layer patched over it — offers
 * MCP server setup, cross-connection tool search and connection troubleshooting
 * (and the Connectors tab of `ui-sdkwork-markets`, which embeds that plugin's
 * panel) without an installer step.
 *
 * The assertions below read the artifacts as shipped rather than pinning source
 * text: the row exists and is enabled, the package resolves with both halves
 * declared and present, the browser half registers no page of its own (the
 * market's Connectors category is its only surface), the Host half serves the
 * panel page that tab frames and answers the market's `ping` probe, and the
 * shipped page still speaks the messages the tab answers. Those last four are
 * the soft contracts between the two packages: `ui-sdkwork-markets` hard-codes
 * the panel path, the probe method and the message names, so a rename has to
 * fail here instead of leaving a tab that frames nothing or a Prompt button
 * that times out.
 *
 * One more contract belongs to the migration that replaced the third-party
 * connector: the market is no longer bundled with the plugin. The Host half
 * loads it from the `sdkwork-mcp` application through that application's
 * generated App SDK, so this spec pins the SDK dependency and the catalog module
 * and fails if a bundled catalog ever comes back as the real source.
 */

import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parseEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import type { EntryOptions } from '@deepseek-ai/cordis-plugin-loader'
import { evaluatePluginCompatibility } from '@deepseek-ai/dsh-app-boot'

/** Loader row id and npm name of the built-in MCP connector plugin. */
const ROW_ID = 'sdkwork-mcp-connector'
const PACKAGE_NAME = '@sdkwork/dsh-mcp-connector'

/** The keyed `main` panel the Connectors tab embeds; the SHIPPED PAGE, not a registration. */
const PANEL_ID = 'mcp-connector'

/**
 * A registration of the plugin's own entry, which the one market surface
 * forbids: the browser half is reached through the market's Connectors category,
 * so it may frame nothing of its own.
 */
const MAIN_PANEL_REGISTRATION = /name:\s*["']main["']/
const SIDEBAR_ENTRY_REGISTRATION = /name:\s*["']sidebar\.(?:panellist|footer\.action)["']/

/** The page the plugin's Host half serves and the tab frames. */
const SURFACE_ROUTE = '/mcp-connector/ui'

/**
 * The frame protocol the two packages share: the page's requests and the host
 * frame's answers. A rename in either shipped half breaks the Connectors tab's
 * workspace scope or its example-Prompt hand-off.
 */
const MESSAGE_TYPES = [
  'mcp-connector:workspace-context-request',
  'mcp-connector:workspace-context',
  'mcp-connector:start-session',
  'mcp-connector:start-session-result',
]

/**
 * The host-owned toolbar protocol: the page accepts the header's view switch,
 * search, category, add action and locale, and reports its view, category rail
 * and counts back. The shipped page must keep every name, and the host-owned
 * mode must keep the rule that hides the page's own header; otherwise the tab
 * shows two toolbars — or two category rails — again.
 */
const HOST_TOOLBAR_MESSAGES = [
  'mcp-connector:host-toolbar',
  'mcp-connector:host-view',
  'mcp-connector:host-search',
  'mcp-connector:host-category',
  'mcp-connector:host-add',
  'mcp-connector:host-refresh',
  'mcp-connector:host-catalog-changed',
  'mcp-connector:host-state',
  'mcp-connector:host-locale',
]

/**
 * The rule that drops the page's own header — its toolbar and its category
 * rail — while the application header owns both.
 */
const HOST_TOOLBAR_RULE = "html[data-host-toolbar='true'] header { display: none; }"

/**
 * The panel's accent family, which `ui-sdkwork-markets` re-points at the host
 * brand when it frames the page. A rename must fail here: the tab would
 * otherwise keep the panel's own indigo next to the application's chrome without
 * a single test noticing.
 */
const PANEL_ACCENT_VARIABLES = ['--accent', '--accent-hover', '--accent-light']

/** The Host services the connector's one plugin row depends on. */
const HOST_SERVICES = ['tools', 'storageDomain', 'loader', 'workspaceRegistry']

/** The published SDK that carries the sdkwork-mcp catalog records. */
const CATALOG_SDK = '@sdkwork/mcp-app-sdk'

/** The Host module that turns sdkwork-mcp catalog records into descriptors. */
const CATALOG_MODULE = 'lib/sdkwork-catalog.js'

/** A bare workspace-package import, which cannot resolve in a packaged runtime. */
const BARE_SDK_IMPORT = /from\s+['"]@sdkwork\//u

/**
 * The cloud catalog reader, however the bundle spells its export: the bundled
 * module hoists one `export { ... }` list instead of naming each one inline.
 */
const CATALOG_READER_EXPORT = /export\s+(?:async\s+)?(?:function\s+)?[^;]*\bfetchSdkworkCatalogEntries\b/u

/** The deployment environment settings namespace the catalog source resolves. */
const ENV_SETTINGS_NAMESPACE = 'ui-sdkwork-env'

/** One shipped file of the linked package, with its source when readable. */
interface Artifact {
  readonly path: string
  readonly exists: boolean
  readonly source?: string
}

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
 * Everything this integration reads out of the linked package.
 * @returns the manifest (when it resolves) and the shipped files it depends on.
 */
function inspect(): { manifest: Record<string, unknown> | undefined; root: string | undefined; present: Artifact[] } {
  const root = packageRoot()
  if (root === undefined) return { manifest: undefined, root, present: [] }
  const manifest = JSON.parse(artifact(root, 'package.json')) as Record<string, unknown>
  // The two entry artifacts are the paths the manifest exports; the panel page,
  // the route module and the cloud-catalog module are fixed paths the plugin's
  // own halves use.
  const entryPaths = (['.', './client'] as const)
    .map(key => (manifest.exports as Record<string, unknown> | undefined)?.[key])
    .filter((value): value is string => typeof value === 'string')
  const present = [...entryPaths, 'lib/web.js', 'ui/index.html', CATALOG_MODULE].map((relative) => {
    if (!existsSync(join(root, relative))) return { path: relative, exists: false }
    return { path: relative, exists: true, source: artifact(root, relative) }
  })
  return { manifest, root, present }
}

/**
 * Every way the composed connector integration can be incomplete.
 * @param row - the composed Loader row, or undefined when the patch lost it.
 * @param manifest - the linked package manifest, or undefined when unresolved.
 * @param present - the shipped files, with their source when readable.
 * @returns one message per violation, empty when the integration is complete.
 */
function violations(
  row: EntryOptions | undefined,
  manifest: Record<string, unknown> | undefined,
  present: readonly Artifact[],
): string[] {
  const found: string[] = []
  if (row === undefined) found.push(`the web patch declares no ${ROW_ID} row`)
  else {
    if (row.name !== PACKAGE_NAME) found.push(`${ROW_ID} names ${String(row.name)}, not ${PACKAGE_NAME}`)
    if (row.disabled !== undefined) found.push(`${ROW_ID} is not enabled by default`)
  }
  if (manifest === undefined) {
    found.push(`${PACKAGE_NAME} does not resolve from this bundle (is plugins/${ROW_ID} present?)`)
    return found
  }
  const dsh = manifest.dsh
  const client = typeof dsh === 'object' && dsh !== null
    ? (dsh as { client?: { platform?: unknown } }).client
    : undefined
  if (client?.platform !== 'web') found.push(`${PACKAGE_NAME} declares no dsh.client web half`)
  const bundle = typeof dsh === 'object' && dsh !== null
    ? (dsh as { bundle?: { patch?: unknown } }).bundle
    : undefined
  // The package ships its own bundle patch. It must not be the only mount — the
  // profile does not list it, this bundle's row is the single composition — but
  // a package that stopped declaring one at all is worth noticing.
  if (bundle?.patch === undefined) found.push(`${PACKAGE_NAME} declares no dsh.bundle.patch`)
  // The catalog SDK is a build input, never a runtime dependency: the shipped
  // catalog module inlines it, because the published SDKWork packages are
  // source-only workspace members that a packaged runtime never installs (and
  // the Desktop package closure refuses to ship one at all).
  const buildInputs = manifest.devDependencies
  const declaresSdk = typeof buildInputs === 'object' && buildInputs !== null
    && Object.hasOwn(buildInputs as Record<string, unknown>, CATALOG_SDK)
  if (!declaresSdk) found.push(`${PACKAGE_NAME} lists no ${CATALOG_SDK} build input`)
  const runtimeDependencies = manifest.dependencies
  if (typeof runtimeDependencies === 'object' && runtimeDependencies !== null
    && Object.hasOwn(runtimeDependencies as Record<string, unknown>, CATALOG_SDK)) {
    found.push(`${PACKAGE_NAME} keeps ${CATALOG_SDK} as a runtime dependency; the shipped catalog module must inline it`)
  }
  for (const entry of present) {
    if (!entry.exists) {
      found.push(`${PACKAGE_NAME} is missing its built ${entry.path}`)
      continue
    }
    if (entry.source === undefined) continue
    if (entry.path.endsWith('client.js')) {
      // The connector page is the Connectors category of the one market
      // surface, which frames it. This browser half must not register a `main`
      // panel, sidebar row, or footer entry of its own: each would be a second,
      // independent page outside that category row.
      for (const pattern of [MAIN_PANEL_REGISTRATION, SIDEBAR_ENTRY_REGISTRATION]) {
        if (pattern.test(source(entry))) found.push(`${PACKAGE_NAME} registers an entry of its own: ${pattern}`)
      }
      for (const type of MESSAGE_TYPES) {
        if (!source(entry).includes(type)) found.push(`${PACKAGE_NAME} client half declares no ${type} message`)
      }
    } else if (entry.path.endsWith(CATALOG_MODULE)) {
      // The cloud catalog module is what makes the market the sdkwork-mcp
      // application's data instead of a bundled JSON file. It must carry the
      // generated App SDK inline: the packaged application installs no
      // workspace-only SDKWork package, so a bare import would fail at load.
      if (BARE_SDK_IMPORT.test(source(entry))) {
        found.push(`${PACKAGE_NAME} ships a bare ${CATALOG_SDK} import; the catalog module must inline it`)
      }
      if (!source(entry).includes('createClient') || !source(entry).includes('SdkworkAppClient')) {
        found.push(`${PACKAGE_NAME} carries no generated ${CATALOG_SDK} client`)
      }
      if (!source(entry).includes(ENV_SETTINGS_NAMESPACE)) {
        found.push(`${PACKAGE_NAME} resolves no ${ENV_SETTINGS_NAMESPACE} deployment environment`)
      }
      if (!CATALOG_READER_EXPORT.test(source(entry))) {
        found.push(`${PACKAGE_NAME} exposes no cloud catalog reader`)
      }
    } else if (entry.path.endsWith('index.js')) {
      for (const service of HOST_SERVICES) {
        if (!new RegExp(`inject\\s*=\\s*\\[[^\\]]*'${service}'`).test(source(entry))) {
          found.push(`${PACKAGE_NAME} host half does not inject ${service}`)
        }
      }
    } else if (entry.path.endsWith('web.js')) {
      // The tab frames this exact route; the Host half is what serves it.
      if (!source(entry).includes(`path: '${SURFACE_ROUTE}'`)) {
        found.push(`${PACKAGE_NAME} host half serves no ${SURFACE_ROUTE} panel page`)
      }
    } else if (entry.path.endsWith('index.html')) {
      for (const type of MESSAGE_TYPES) {
        if (!source(entry).includes(type)) found.push(`${PACKAGE_NAME} panel page declares no ${type} message`)
      }
      // The accent family is what the framing page re-points at the host brand.
      for (const variable of PANEL_ACCENT_VARIABLES) {
        if (!new RegExp(`${variable}\\s*:`).test(source(entry))) {
          found.push(`${PACKAGE_NAME} panel page declares no ${variable} accent variable`)
        }
      }
    }
  }
  return found
}

/** The readable source of one present artifact. */
function source(entry: Artifact): string {
  if (entry.source === undefined) throw new Error(`${entry.path} has no source`)
  return entry.source
}

describe('built-in MCP connector', () => {
  it('composes sdkwork-mcp-connector by default from the in-tree plugin', () => {
    const { manifest, present } = inspect()
    expect(violations(rows().find(row => row.id === ROW_ID), manifest, present)).toEqual([])
    // Both entry halves must be the shipped artifacts: the repository builds
    // them from the vendored `src/` modules (see
    // `scripts/build-sdkwork-mcp-connector.mjs`), and the panel page and the
    // cloud catalog module travel with them.
    expect(present.map(entry => entry.path)).toEqual([
      './lib/index.js', './lib/client.js', 'lib/web.js', 'ui/index.html', CATALOG_MODULE,
    ])
  })

  it('activates the Connectors tab and the market page it lives on', () => {
    // Two activation edges, both silent when broken: a client module waits
    // forever on a package its composition never loads, and the page it belongs
    // to renders nothing at all — the failure the Connectors tab showed as an
    // empty built-in view while every unit test passed.
    const composed = rows()
    const ids = composed.map(row => row.id)
    for (const required of ['ui-sdkwork-markets', 'ui-connectors']) {
      if (!ids.includes(required)) throw new Error(`the composition no longer mounts ${required}`)
    }
    const market = JSON.parse(
      readFileSync(require.resolve('@deepseek-ai/dsh-client-ui-sdkwork-markets/package.json'), 'utf8'),
    ) as { dsh?: { client?: { inject?: string[] } } }
    const injects = market.dsh?.client?.inject ?? []
    // The fork replaces the upstream column with its own package, at the same row
    // id. A market row naming the replaced package never activates, and neither
    // does anything it hosts.
    if (injects.includes('@deepseek-ai/dsh-client-ui-sidebar')) {
      throw new Error('ui-sdkwork-markets injects the replaced upstream sidebar package')
    }
    if (!injects.includes('@deepseek-ai/dsh-client-ui-sdkwork-sidebar')) {
      throw new Error('ui-sdkwork-markets does not inject the sidebar package this composition mounts')
    }
  })

  it('ships no bundled connector catalog', () => {
    // The market belongs to the sdkwork-mcp application. A `catalog/` directory
    // in the plugin would be a second, silent source of truth.
    const { root } = inspect()
    if (root === undefined) throw new Error('the integration is already incomplete')
    expect(existsSync(join(root, 'catalog', 'catalog.json'))).toBe(false)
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
    expect(violations(row, undefined, present))
      .toEqual([`${PACKAGE_NAME} does not resolve from this bundle (is plugins/${ROW_ID} present?)`])
    expect(violations(row, { ...manifest, dsh: {}, devDependencies: {} }, present))
      .toEqual([
        `${PACKAGE_NAME} declares no dsh.client web half`,
        `${PACKAGE_NAME} declares no dsh.bundle.patch`,
        `${PACKAGE_NAME} lists no ${CATALOG_SDK} build input`,
      ])
    // A runtime dependency is the failure the desktop package closure refuses:
    // it cannot ship a workspace member, so the connector would vanish from the
    // installed application.
    expect(violations(row, {
      ...manifest,
      dependencies: { ...(manifest.dependencies as Record<string, unknown>), [CATALOG_SDK]: 'workspace:*' },
    }, present))
      .toEqual([`${PACKAGE_NAME} keeps ${CATALOG_SDK} as a runtime dependency; the shipped catalog module must inline it`])
    expect(violations(row, manifest, present.map(entry => ({ ...entry, exists: false }))))
      .toEqual(present.map(entry => `${PACKAGE_NAME} is missing its built ${entry.path}`))
  })

  it('pins the panel key and frame protocol the Connectors tab reads', () => {
    const { manifest, present } = inspect()
    const row = rows().find(candidate => candidate.id === ROW_ID)
    if (row === undefined || manifest === undefined) throw new Error('the integration is already incomplete')
    const without = (path: string, replacement: string): Artifact[] => present.map(entry => (
      entry.path === path ? { ...entry, source: replacement } : entry
    ))

    // A browser half that carries none of the frame protocol fails here.
    expect(violations(row, manifest, without('./lib/client.js', 'export const apply = () => {}')))
      .toEqual([
        ...MESSAGE_TYPES.map(type => `${PACKAGE_NAME} client half declares no ${type} message`),
      ])

    // The frame protocol is the only wire the two packages share, and both
    // shipped halves must still carry it.
    const clientOnly = MESSAGE_TYPES.join('\n')
    expect(violations(row, manifest, without('./lib/client.js', clientOnly))).toEqual([])
    // An entry of its own is what the one market surface forbids.
    for (const registration of [`name: 'main', key: '${PANEL_ID}'`, `name: 'sidebar.panellist', id: '${PANEL_ID}'`]) {
      expect(violations(row, manifest, without('./lib/client.js', `${registration}\n${clientOnly}`)))
        .toEqual([expect.stringContaining('registers an entry of its own')])
    }
    expect(violations(row, manifest, without('ui/index.html', '<html></html>')))
      .toEqual([
        ...MESSAGE_TYPES.map(type => `${PACKAGE_NAME} panel page declares no ${type} message`),
        ...PANEL_ACCENT_VARIABLES.map(variable => `${PACKAGE_NAME} panel page declares no ${variable} accent variable`),
      ])

    // The accent family is the other half of the panel contract: the tab
    // re-points it at the host brand, so a page that renamed one of those
    // variables would silently keep the panel's own indigo.
    const messagesOnly = `<html>${MESSAGE_TYPES.join('\n')}</html>`
    expect(violations(row, manifest, without('ui/index.html', messagesOnly)))
      .toEqual(PANEL_ACCENT_VARIABLES.map(variable => `${PACKAGE_NAME} panel page declares no ${variable} accent variable`))

    // The Host half is the half that makes a connection real: the local
    // connections, the credentials, and the managed mcp-client entries all hang
    // off these services.
    expect(violations(row, manifest, without('./lib/index.js', 'export const inject = [];')))
      .toEqual(HOST_SERVICES.map(service => `${PACKAGE_NAME} host half does not inject ${service}`))
    for (const service of HOST_SERVICES) {
      // One missing service is enough to fail.
      const partial = `export const inject = [${HOST_SERVICES.filter(other => other !== service)
        .map(other => `'${other}'`).join(', ')}];`
      expect(violations(row, manifest, without('./lib/index.js', partial)))
        .toEqual([`${PACKAGE_NAME} host half does not inject ${service}`])
    }

    // The panel page is what the tab frames; without the route there is nothing
    // to frame.
    expect(violations(row, manifest, without('lib/web.js', 'export function mountWebRoutes() {}')))
      .toEqual([`${PACKAGE_NAME} host half serves no ${SURFACE_ROUTE} panel page`])
  })

  it('lets the application header own the connector toolbar', () => {
    const { root } = inspect()
    if (root === undefined) throw new Error('the integration is already incomplete')
    const page = artifact(root, 'ui/index.html')
    // Every host command and the page's report are shipped strings; the tab's
    // header draws the controls, so the page has to answer all of them.
    for (const type of HOST_TOOLBAR_MESSAGES) {
      expect(page).toContain(type)
    }
    // And the page must drop its own header in that mode: two toolbars — or two
    // category rails — in one tab is the regression this mode prevents.
    expect(page).toContain(HOST_TOOLBAR_RULE)
    // The rail is part of that header, and it travels as data: the page reports
    // its chips, takes the host's selected code, and the host appends its own
    // official-connector category ahead of them.
    expect(page).toMatch(/function applyHostCategory\(/)
    expect(page).toMatch(/categories:\s*CATEGORIES\.map/)
    expect(page).toContain('id="market-nav"')
    // The standalone page keeps the toolbar markup, so the same artifact still
    // works outside the application frame.
    expect(page).toContain('id="add-connection"')
    expect(page).toContain('id="search"')
  })

  it('answers the market page\'s panel probe from the Host route', () => {
    const { root } = inspect()
    if (root === undefined) throw new Error('the integration is already incomplete')
    // The market frames this page only after the Host half answers `ping`: the
    // browser half registers no panel for the page to observe, so this route
    // method is the only liveness fact the two packages share. Its answer names
    // the page the tab frames and nothing else.
    expect(artifact(root, 'lib/web.js')).toContain("['ping'")
    expect(artifact(root, 'lib/index.js')).toContain('async ping()')
    expect(artifact(root, 'lib/index.js')).toContain(`surfacePath: '${SURFACE_ROUTE}/'`)
  })

  it('loads the market from the sdkwork-mcp application, never from a bundled catalog', () => {
    const { manifest, present } = inspect()
    const row = rows().find(candidate => candidate.id === ROW_ID)
    if (row === undefined || manifest === undefined) throw new Error('the integration is already incomplete')
    const catalog = present.find(entry => entry.path === CATALOG_MODULE)
    if (catalog === undefined) throw new Error('the integration is already incomplete')
    const without = (replacement: string): Artifact[] => present.map(entry => (
      entry.path === CATALOG_MODULE ? { ...entry, source: replacement } : entry
    ))

    expect(violations(row, manifest, without('export const nothing = true;')))
      .toEqual([
        `${PACKAGE_NAME} carries no generated ${CATALOG_SDK} client`,
        `${PACKAGE_NAME} resolves no ${ENV_SETTINGS_NAMESPACE} deployment environment`,
        `${PACKAGE_NAME} exposes no cloud catalog reader`,
      ])
    // The bundled subpath is the only transport, and it is inlined: the shipped
    // module resolves no workspace package at runtime, so a reader rewritten to
    // import the SDK again must fail here instead of at application boot.
    const bareSdk = 'import { createClient, SdkworkAppClient } from \'@sdkwork/mcp-app-sdk/generated\';\n'
      + `${ENV_SETTINGS_NAMESPACE}\nexport function fetchSdkworkCatalogEntries() {}`
    expect(violations(row, manifest, without(bareSdk)))
      .toEqual([`${PACKAGE_NAME} ships a bare ${CATALOG_SDK} import; the catalog module must inline it`])
    expect(source(catalog)).toContain('createClient')
    expect(BARE_SDK_IMPORT.test(source(catalog))).toBe(false)
  })

  it('stays enabled under every desktop layer a shipped build applies', () => {
    // The desktop profile composes this bundle and patches over it, so the row
    // arrives in a desktop build with no second declaration. What could still
    // take the connector away is an override layer disabling it by id; neither
    // the desktop bundle patch nor the desktop host's own override does.
    for (const layer of desktopLayerPaths) {
      const addressed = rows(layer).find(candidate => candidate.id === ROW_ID)
      expect(
        addressed === undefined || addressed.disabled === undefined,
        `${ROW_ID} is disabled by ${layer}`,
      ).toBe(true)
      // A layer that re-points the row at another package is the other way to
      // lose the connector without saying "disabled".
      if (addressed !== undefined) expect(addressed.name).toBe(PACKAGE_NAME)
    }
  })

  it('declares dsh requirements this running version satisfies', () => {
    // A second, silent way to lose the row: the launcher denies every row whose
    // manifest the running dsh version rejects, before the Loader imports it.
    // The surface then reports only that the connector plugin is not mounted, so
    // a package whose dsh peer ranges went stale when the runtime took its next
    // minor version disappears with nothing to read. The check is the launcher's
    // own, so a range that passes here is one the shipped row actually mounts
    // with.
    const { manifest } = inspect()
    if (manifest === undefined) throw new Error('the integration is already incomplete')
    expect(evaluatePluginCompatibility(manifest)).toBeUndefined()
  })
})
