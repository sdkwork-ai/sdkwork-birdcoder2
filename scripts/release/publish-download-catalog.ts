/**
 * Publish one verified ModelScope mirror into the selected OEM's Deploy
 * download catalog: log in to that OEM's IAM, call its app-api publication
 * command, then read the public downloads projection back.
 *
 * OEM selection is domain-only and explicit. Credentials and the resulting
 * access token belong to that domain; nothing is reused across domains.
 *
 * Usage:
 *   tsx scripts/release/publish-download-catalog.ts \
 *     --oem-domain <domain> --environment production --version <x.y.z> \
 *     --channel nightly|stable --dataset <owner/name> --manifest <mirror.json> \
 *     [--username publisher] --password-stdin
 */

import { readFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { isEntry } from './process.ts'
import { normalizeOemDomain } from './dispatch-modelscope-sync.ts'

const DEFAULT_CATALOG_KEY = 'birdcoder-desktop'
const DEFAULT_CARD_KEY = 'desktop'
const REQUEST_TIMEOUT_MS = 30_000

type MirrorFile = {
  readonly path: string
  readonly target: string
  readonly label: string
  readonly sha256: string
  readonly size: number
  readonly url: string
  readonly release?: string
}

type MirrorManifest = {
  readonly provider?: string
  readonly dataset?: string
  readonly version?: string
  readonly channel?: string
  readonly tag?: string
  readonly files?: readonly MirrorFile[]
}

type OemEnvironment = {
  readonly apiBaseUrl?: string
  readonly iamBaseUrl?: string
  readonly deployBaseUrl?: string
  readonly tenantId?: string
}

type OemBinding = {
  readonly key?: string
  readonly brand?: { readonly displayName?: string; readonly primaryDomain?: string }
  readonly release?: { readonly enabled?: boolean }
  readonly environments?: Readonly<Record<string, OemEnvironment>>
  readonly surfaces?: Readonly<Record<string, { readonly deployApplicationUuid?: string }>>
}

type OemCatalog = {
  readonly oems?: Readonly<Record<string, { readonly binding?: string }>>
}

/** One resolved OEM publication target; no credential or token lives here. */
export interface OemPublicationTarget {
  readonly domain: string
  readonly key: string
  readonly displayName: string
  readonly apiBaseUrl: string
  readonly iamBaseUrl: string
  readonly environment: string
  readonly desktopAppId?: string
}

/** The payload shape accepted by Deploy's protected download publication command. */
export interface DownloadPublicationBody {
  readonly catalog: {
    readonly product_key: string
    readonly product_name: string
    readonly product_version: string
    readonly default_channel_key: string
    readonly app_id?: string
  }
  readonly cardKey: string
  readonly card: {
    readonly title: string
    readonly description: string
    readonly icon: string
    readonly tone: string
    readonly kind: string
    readonly badge: string
    readonly primary_strategy: string
    readonly hidden: boolean
    readonly sort_order: number
  }
  readonly items: readonly {
    readonly itemKey: string
    readonly item: {
      readonly platform: string
      readonly architecture: string
      readonly label: string
      readonly file_name: string
      readonly version: string
      readonly release_tag: string
      readonly download_source: { readonly href: string }
      readonly size_bytes: string
      readonly checksum_sha256: string
      readonly primary_action: boolean
      readonly disabled: boolean
      readonly unavailable_label: string
      readonly sort_order: number
    }
  }[]
}

function fail(message: string): never {
  throw new Error(`download publication: ${message}`)
}

function assertText(value: unknown, field: string): asserts value is string {
  if (typeof value !== 'string' || value.trim() === '') fail(`${field} must be a non-empty string`)
}

function requireHttpsUrl(value: unknown, field: string): string {
  assertText(value, field)
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    fail(`${field} must be an absolute URL`)
  }
  if (parsed.protocol !== 'https:') fail(`${field} must use HTTPS`)
  return parsed.href.replace(/\/+$/u, '')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Resolve the selected OEM domain to its own CloudRouter API and IAM origins.
 *
 * The catalog `default` is never used: publication requires an explicit domain.
 * @param root - repository root holding etc/oem/oem.catalog.json.
 * @param rawDomain - selected OEM primary domain.
 * @param environment - binding environment, normally production.
 * @returns The exact binding target.
 */
export function resolveOemPublicationTarget(
  root: string,
  rawDomain: string,
  environment: string,
): OemPublicationTarget {
  const domain = normalizeOemDomain(rawDomain)
  const catalogPath = resolve(root, 'etc/oem/oem.catalog.json')
  let catalog: OemCatalog
  try {
    catalog = JSON.parse(readFileSync(catalogPath, 'utf8')) as OemCatalog
  } catch (error) {
    fail(`cannot read OEM catalog ${catalogPath}: ${error instanceof Error ? error.message : String(error)}`)
  }
  const entries = catalog.oems ?? {}
  const matches: { key: string; binding: OemBinding }[] = []
  for (const [key, entry] of Object.entries(entries)) {
    if (typeof entry.binding !== 'string' || entry.binding.trim() === '') continue
    let binding: OemBinding
    try {
      binding = JSON.parse(readFileSync(resolve(root, 'etc/oem', entry.binding), 'utf8')) as OemBinding
    } catch {
      continue
    }
    if (binding.brand?.primaryDomain?.trim().toLowerCase() === domain) matches.push({ key, binding })
  }
  if (matches.length !== 1) fail(`OEM domain ${domain} matches ${String(matches.length)} bindings; expected exactly one`)
  const matched = matches[0]
  if (matched === undefined) fail(`OEM domain ${domain} has no binding`)
  if (matched.binding.release?.enabled !== true) fail(`OEM binding ${matched.key} for ${domain} is staged`)
  const selected = matched.binding.environments?.[environment]
  if (selected === undefined) fail(`OEM binding ${matched.key} has no ${environment} environment`)
  const desktopAppId = matched.binding.surfaces?.['sdkwork-birdcoder2-desktop']?.deployApplicationUuid?.trim()
  return {
    domain,
    key: matched.key,
    displayName: matched.binding.brand?.displayName?.trim() || matched.key,
    apiBaseUrl: requireHttpsUrl(
      selected.apiBaseUrl ?? selected.deployBaseUrl,
      `OEM ${matched.key} ${environment} apiBaseUrl`,
    ),
    iamBaseUrl: requireHttpsUrl(selected.iamBaseUrl, `OEM ${matched.key} ${environment} iamBaseUrl`),
    environment,
    ...(desktopAppId === undefined || desktopAppId === '' ? {} : { desktopAppId }),
  }
}

const TARGET_LAYOUT: Readonly<Record<string, { readonly itemKey: string; readonly platform: string; readonly architecture: string }>> = {
  'win-x64': { itemKey: 'win-x64', platform: 'windows', architecture: 'x64' },
  'win-arm64': { itemKey: 'win-arm64', platform: 'windows', architecture: 'arm64' },
  'mac-x64': { itemKey: 'macos-x64', platform: 'macos', architecture: 'x64' },
  'mac-arm64': { itemKey: 'macos-arm64', platform: 'macos', architecture: 'arm64' },
  'linux-x64': { itemKey: 'linux-x64', platform: 'linux', architecture: 'x64' },
  'linux-arm64': { itemKey: 'linux-arm64', platform: 'linux', architecture: 'arm64' },
}

/**
 * Build the app-api publication command from the staged ModelScope manifest.
 * @param manifest - verified mirror manifest for one GitHub Release.
 * @param target - resolved OEM target.
 * @param expected - required dataset, version, and channel to prevent mismatches.
 * @returns The payload understood by Deploy's download publication route.
 */
export function buildDownloadPublication(
  manifest: MirrorManifest,
  target: OemPublicationTarget,
  expected: { readonly dataset: string; readonly version: string; readonly channel: string },
): DownloadPublicationBody {
  if (manifest.provider !== 'modelscope') fail('the publication manifest must come from a ModelScope mirror')
  if (manifest.dataset !== expected.dataset) fail(`manifest dataset ${String(manifest.dataset)} does not match ${expected.dataset}`)
  if (manifest.version !== expected.version) fail(`manifest version ${String(manifest.version)} does not match ${expected.version}`)
  if (manifest.channel !== expected.channel) fail(`manifest channel ${String(manifest.channel)} does not match ${expected.channel}`)
  const files = manifest.files ?? []
  if (files.length === 0) fail('the publication manifest lists no installers')
  const items = files.map((file, index) => {
    const targetLayout = TARGET_LAYOUT[file.target]
    if (targetLayout === undefined) fail(`unsupported installer target ${file.target}`)
    requireHttpsUrl(file.url, `${file.target} download URL`)
    if (!/^[0-9a-f]{64}$/u.test(file.sha256)) fail(`${file.target} has no SHA-256 digest`)
    if (!Number.isSafeInteger(file.size) || file.size <= 0) fail(`${file.target} has no positive byte size`)
    return {
      itemKey: targetLayout.itemKey,
      item: {
        platform: targetLayout.platform,
        architecture: targetLayout.architecture,
        label: file.label,
        file_name: basename(file.path),
        version: expected.version,
        release_tag: manifest.tag ?? `birdcoder-v${expected.version}`,
        download_source: { href: file.url },
        size_bytes: String(file.size),
        checksum_sha256: file.sha256,
        primary_action: file.target === 'win-x64',
        disabled: false,
        unavailable_label: '',
        sort_order: index,
      },
    }
  })
  return {
    catalog: {
      ...(target.desktopAppId === undefined ? {} : { app_id: target.desktopAppId }),
      product_key: 'app.sdkwork.birdcoder',
      product_name: target.displayName,
      product_version: expected.version,
      default_channel_key: expected.channel,
    },
    cardKey: DEFAULT_CARD_KEY,
    card: {
      title: `${target.displayName} Desktop`,
      description: `Install ${target.displayName} on Windows, macOS or Linux. The build matches the CPU architecture of your machine.`,
      icon: 'desktop',
      tone: 'brand',
      kind: 'desktop',
      badge: '',
      primary_strategy: 'detected-platform',
      hidden: false,
      sort_order: 0,
    },
    items,
  }
}

function envelopeData(body: unknown, action: string): Record<string, unknown> {
  if (!isRecord(body)) fail(`${action} returned no JSON object`)
  const data = body.data
  if (isRecord(data)) {
    if (isRecord(data.item)) return data.item
    return data
  }
  fail(`${action} returned no data`)
}

async function readResponse(response: Response, action: string): Promise<unknown> {
  const text = await response.text()
  let body: unknown
  try {
    body = text === '' ? {} : JSON.parse(text)
  } catch {
    fail(`${action} returned non-JSON (HTTP ${String(response.status)})`)
  }
  if (!response.ok) {
    const detail = isRecord(body) && typeof body.detail === 'string'
      ? body.detail
      : isRecord(body) && typeof body.title === 'string' ? body.title : 'request failed'
    fail(`${action} failed (HTTP ${String(response.status)}): ${detail}`)
  }
  return body
}

/** The two domain-scoped credentials returned by that OEM's password login. */
export interface OemSessionTokens {
  readonly accessToken: string
  readonly authToken: string
}

/**
 * Log in against the selected OEM's IAM server with the publisher's password.
 * @param target - domain-selected OEM target.
 * @param username - publisher username in that OEM database.
 * @param password - write-only publisher password.
 * @param fetchImpl - test seam.
 * @returns Access and auth tokens issued by that OEM's IAM.
 */
export async function loginToOem(
  target: OemPublicationTarget,
  username: string,
  password: string,
  fetchImpl: typeof fetch = fetch,
): Promise<OemSessionTokens> {
  assertText(username, 'publisher username')
  assertText(password, 'publisher password')
  const response = await fetchImpl(`${target.iamBaseUrl}/app/v3/api/auth/sessions`, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({
      grantType: 'password',
      username,
      password,
      loginScope: 'TENANT',
      deviceId: 'modelscope-release-publisher',
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  const item = envelopeData(await readResponse(response, 'OEM publisher login'), 'OEM publisher login')
  assertText(item.accessToken, 'OEM login accessToken')
  assertText(item.authToken, 'OEM login authToken')
  return { accessToken: item.accessToken, authToken: item.authToken }
}

async function readPublishedCatalog(
  target: OemPublicationTarget,
  catalogKey: string,
  version: string,
  fetchImpl: typeof fetch,
): Promise<void> {
  const url = `${target.apiBaseUrl}/app/v3/api/downloads/catalog/${encodeURIComponent(catalogKey)}`
  const response = await fetchImpl(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  const data = envelopeData(await readResponse(response, 'reading the published download catalog'), 'reading the published download catalog')
  const product = data.product
  if (!isRecord(product) || product.version !== version) fail('the published download catalog does not report the mirrored version')
  const cards: readonly unknown[] = Array.isArray(data.cards) ? (data.cards as readonly unknown[]) : []
  let actionCount = 0
  for (const card of cards) {
    if (isRecord(card) && Array.isArray(card.actions)) actionCount += card.actions.length
  }
  if (actionCount === 0) fail('the published download catalog exposes no installer actions')
}

/**
 * Log in and publish the complete download catalog on the selected OEM domain.
 * @param options - target, expected mirror identity, manifest, and login credentials.
 * @param fetchImpl - test seam.
 * @returns The resolved domain and installed item count.
 */
export async function publishDownloadCatalog(
  options: {
    readonly target: OemPublicationTarget
    readonly manifest: MirrorManifest
    readonly version: string
    readonly channel: string
    readonly dataset: string
    readonly username: string
    readonly password: string
    readonly catalogKey?: string
  },
  fetchImpl: typeof fetch = fetch,
): Promise<{ readonly oemDomain: string; readonly catalogKey: string; readonly installers: number; readonly version: string }> {
  const catalogKey = options.catalogKey ?? DEFAULT_CATALOG_KEY
  const body = buildDownloadPublication(options.manifest, options.target, {
    dataset: options.dataset,
    version: options.version,
    channel: options.channel,
  })
  const tokens = await loginToOem(options.target, options.username, options.password, fetchImpl)
  const response = await fetchImpl(`${options.target.apiBaseUrl}/app/v3/api/download_publications/${encodeURIComponent(catalogKey)}`, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${tokens.authToken}`,
      'access-token': tokens.accessToken,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  const published = envelopeData(await readResponse(response, 'publishing the download catalog'), 'publishing the download catalog')
  if (published.status !== 'PUBLISHED') fail(`download catalog publication returned status ${String(published.status)}`)
  await readPublishedCatalog(options.target, catalogKey, options.version, fetchImpl)
  return { oemDomain: options.target.domain, catalogKey, installers: body.items.length, version: options.version }
}

function readPasswordFromStdin(): string {
  if (process.stdin.isTTY) fail('--password-stdin expects the publisher password piped on stdin')
  const password = readFileSync(0, 'utf8').replace(/(?:\r?\n)+$/u, '')
  if (password === '') fail('stdin carried no publisher password')
  return password
}

function usage(): string {
  return [
    'Usage: tsx scripts/release/publish-download-catalog.ts [options]',
    '  --oem-domain <domain>      OEM primary domain (or SDKWORK_OEM_DOMAIN); never a binding key',
    '  --environment <name>       OEM environment (default: production)',
    '  --version <x.y.z>          Mirrored release version',
    '  --channel nightly|stable   Mirrored release channel',
    '  --dataset <owner/name>     Mirrored ModelScope dataset',
    '  --manifest <mirror.json>   Verified mirror manifest',
    '  --catalog-key <key>        Download catalog key (default: birdcoder-desktop)',
    '  --username <name>          Publisher username (default: publisher)',
    '  --password-stdin           Read the publisher password from stdin',
  ].join('\n')
}

async function runCli(): Promise<void> {
  const { values } = parseArgs({
    options: {
      'oem-domain': { type: 'string' },
      environment: { type: 'string', default: 'production' },
      version: { type: 'string' },
      channel: { type: 'string' },
      dataset: { type: 'string' },
      manifest: { type: 'string' },
      'catalog-key': { type: 'string' },
      username: { type: 'string', default: 'publisher' },
      'password-stdin': { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
    allowPositionals: false,
  })
  if (values.help) {
    console.log(usage())
    return
  }
  const rawDomain = values['oem-domain'] ?? process.env.SDKWORK_OEM_DOMAIN ?? ''
  if (rawDomain.trim() === '') fail('--oem-domain is required; publication never falls back to the OEM catalog default')
  const version = values.version
  const channel = values.channel
  const dataset = values.dataset
  const manifestPath = values.manifest
  assertText(version, '--version')
  assertText(dataset, '--dataset')
  assertText(manifestPath, '--manifest')
  if (channel !== 'nightly' && channel !== 'stable') fail('--channel must be nightly or stable')
  const password = readPasswordFromStdin()
  const target = resolveOemPublicationTarget(process.cwd(), rawDomain, values.environment)
  const manifest = JSON.parse(readFileSync(resolve(manifestPath), 'utf8')) as MirrorManifest
  const result = await publishDownloadCatalog({
    target,
    manifest,
    version,
    channel,
    dataset,
    username: values.username,
    password,
    ...(values['catalog-key'] === undefined ? {} : { catalogKey: values['catalog-key'] }),
  })
  console.log(`Published ${result.version} (${channel}) for OEM ${result.oemDomain}: ${result.catalogKey}, ${String(result.installers)} installers.`)
}

if (isEntry(import.meta.url)) {
  void runCli().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
